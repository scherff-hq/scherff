import { afterEach, expect, test } from 'bun:test'
import type { Intent } from '@scherff/sdk'
import { foldersStateSchema } from '@scherff/client/schemas'
import { ORIGIN, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, fakeCore, ulid } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function up(prepare: (core: FakeCore) => void = () => undefined) {
  const core = fakeCore()
  prepare(core)
  core.rigged.logged.length = 0
  const site = await startSite(core)
  sites.push(site)
  await settle(core)
  await Bun.sleep(20)
  return { core, site, cookie: await signedIn(site.base, core.rigged) }
}

function post(site: Site, path: string, cookie: string, body: unknown): Promise<Response> {
  return fetch(`${site.base}${path}`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function createFolder(site: Site, cookie: string, name: string): Promise<string> {
  const response = await post(site, '/api/folders/create', cookie, { name, parentId: null })
  return ((await response.json()) as { folder: { id: string } }).folder.id
}

async function foldersOf(site: Site, cookie: string) {
  return foldersStateSchema.parse(await (await fetch(`${site.base}/api/folders`, { headers: { cookie } })).json())
}

const start = { type: 'session.start', machineId: 'mac', cwd: '/w/demo' } as const

const sentRef = (core: FakeCore): string => {
  const intent = core.sent.at(-1) as Extract<Intent, { type: 'perform' }>
  if (intent.action.type !== 'session.start' || intent.action.ref === undefined) throw new Error('no ref was sent')
  return intent.action.ref
}

async function placed(site: Site, cookie: string, count: number) {
  for (let i = 0; i < 100 && (await foldersOf(site, cookie)).placements.length < count; i++) await Bun.sleep(10)
  return (await foldersOf(site, cookie)).placements
}

test('a launch carrying a folder reaches the core with a ref and without the folder, and the conversation lands in it when the core reports it', async () => {
  const { core, site, cookie } = await up()
  const folderId = await createFolder(site, cookie, 'Work')
  const response = await post(site, '/api/intent', cookie, { type: 'perform', action: start, folderId })
  expect(await response.json()).toEqual({ ok: true })
  expect(core.sent).toHaveLength(1)
  expect(JSON.stringify(core.sent[0])).not.toContain('folderId')
  core.emit({ type: 'session.launched', ref: sentRef(core), conversationId: ulid(7) })
  expect(await placed(site, cookie, 1)).toEqual([{ conversationId: ulid(7), folderId, order: 0 }])
})

test('the conversation goes above the ones already in the folder and only the launch with that ref is placed', async () => {
  const { core, site, cookie } = await up()
  const folderId = await createFolder(site, cookie, 'Work')
  await post(site, '/api/folders/arrange', cookie, { placements: [{ conversationId: ulid(1), folderId, order: 3 }], folders: [] })
  await post(site, '/api/intent', cookie, { type: 'perform', action: start, folderId })
  core.emit({ type: 'session.launched', ref: 'someone-elses-ref', conversationId: ulid(8) })
  core.emit({ type: 'session.launched', ref: sentRef(core), conversationId: ulid(9) })
  const all = await placed(site, cookie, 2)
  expect(all.find((p) => p.conversationId === ulid(9))).toEqual({ conversationId: ulid(9), folderId, order: 2 })
  expect(all.some((p) => p.conversationId === ulid(8))).toBe(false)
  core.emit({ type: 'session.launched', ref: sentRef(core), conversationId: ulid(10) })
  await Bun.sleep(50)
  expect((await foldersOf(site, cookie)).placements.some((p) => p.conversationId === ulid(10))).toBe(false)
})

test('a launch that fails or has no folder places nothing, and a folder removed meanwhile is skipped', async () => {
  const { core, site, cookie } = await up()
  const folderId = await createFolder(site, cookie, 'Work')
  await post(site, '/api/intent', cookie, { type: 'perform', action: start, folderId })
  core.emit({ type: 'session.launched', ref: sentRef(core) })
  await post(site, '/api/intent', cookie, { type: 'perform', action: start })
  expect(JSON.stringify(core.sent.at(-1))).not.toContain('"ref"')
  await post(site, '/api/intent', cookie, { type: 'perform', action: start, folderId })
  const ref = sentRef(core)
  await post(site, '/api/folders/remove', cookie, { id: folderId })
  core.emit({ type: 'session.launched', ref, conversationId: ulid(11) })
  await Bun.sleep(50)
  expect((await foldersOf(site, cookie)).placements).toEqual([])
})

test('a launch the core refuses forgets its ref and an unknown folder is refused before anything is sent', async () => {
  const { core, site, cookie } = await up()
  const folderId = await createFolder(site, cookie, 'Work')
  core.reply = () => ({ ok: false, code: 'offline' })
  const refused = await post(site, '/api/intent', cookie, { type: 'perform', action: start, folderId })
  expect(await refused.json()).toEqual({ ok: false, code: 'offline' })
  const ref = sentRef(core)
  core.emit({ type: 'session.launched', ref, conversationId: ulid(12) })
  await Bun.sleep(50)
  expect((await foldersOf(site, cookie)).placements).toEqual([])
  const sent = core.sent.length
  const unknown = await post(site, '/api/intent', cookie, { type: 'perform', action: start, folderId: 'nope' })
  expect(unknown.status).toBe(400)
  const wrongAction = await post(site, '/api/intent', cookie, { type: 'perform', action: { type: 'settings.sync', on: true }, folderId })
  expect(wrongAction.status).toBe(400)
  expect(core.sent).toHaveLength(sent)
})

const startChat = { type: 'plugin.action', plugin: 'chat', kind: 'start', payload: { connectionId: 'c1', model: 'm-1' } } as const

test('a server chat started with a folder lands in it from the answer of the core', async () => {
  const { core, site, cookie } = await up()
  const folderId = await createFolder(site, cookie, 'Work')
  core.reply = () => ({ ok: true, conversationId: ulid(11) })
  const response = await post(site, '/api/intent', cookie, { type: 'perform', action: startChat, folderId })
  expect(await response.json()).toEqual({ ok: true, conversationId: ulid(11) })
  expect(core.sent.at(-1)).toEqual({ type: 'perform', action: startChat })
  expect(await placed(site, cookie, 1)).toEqual([{ conversationId: ulid(11), folderId, order: 0 }])
})

test('a folder is refused for other plugin actions and unknown folders, and a refused chat places nothing', async () => {
  const { core, site, cookie } = await up()
  const folderId = await createFolder(site, cookie, 'Work')
  for (const [action, folder] of [
    [{ ...startChat, plugin: 'alpha' }, folderId],
    [{ ...startChat, kind: 'close' }, folderId],
    [startChat, 'nope'],
  ] as const) {
    expect((await post(site, '/api/intent', cookie, { type: 'perform', action, folderId: folder })).status).toBe(400)
  }
  expect(core.sent).toHaveLength(0)
  core.reply = () => ({ ok: false, code: 'connection_unknown' })
  await post(site, '/api/intent', cookie, { type: 'perform', action: startChat, folderId })
  await Bun.sleep(30)
  expect((await foldersOf(site, cookie)).placements).toEqual([])
})
