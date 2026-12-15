import { afterEach, expect, test } from 'bun:test'
import { foldersStateSchema, prefsSchema } from '@scherff/client/schemas'
import { openSocket, ORIGIN, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, conversation, fakeCore, ulid } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function boot(core: FakeCore) {
  core.rigged.logged.length = 0
  const site = await startSite(core)
  sites.push(site)
  await settle(core)
  await Bun.sleep(20)
  return { site, cookie: await signedIn(site.base, core.rigged) }
}

async function up(prepare: (core: FakeCore) => void = () => undefined) {
  const core = fakeCore()
  prepare(core)
  return { core, ...(await boot(core)) }
}

function get(site: Site, path: string, cookie: string): Promise<Response> {
  return fetch(`${site.base}${path}`, { headers: { cookie } })
}

function post(site: Site, path: string, cookie: string, body: unknown): Promise<Response> {
  return fetch(`${site.base}${path}`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function createFolder(site: Site, cookie: string, name: string, parentId: string | null = null): Promise<string> {
  const response = await post(site, '/api/folders/create', cookie, { name, parentId })
  return ((await response.json()) as { folder: { id: string } }).folder.id
}

function placeVia(site: Site, cookie: string, conversationId: string, folderId: string | null, order = 0): Promise<Response> {
  return post(site, '/api/folders/arrange', cookie, { placements: [{ conversationId, folderId, order }], folders: [] })
}

async function foldersOf(site: Site, cookie: string) {
  return foldersStateSchema.parse(await (await get(site, '/api/folders', cookie)).json())
}

test('prefs start empty, merge per field and are the same for two sessions of the user', async () => {
  const { core, site, cookie } = await up()
  expect(prefsSchema.parse(await (await get(site, '/api/prefs', cookie)).json())).toEqual({ liveOnly: false, liveOnlyFolders: {}, pinned: [] })
  const saved = await post(site, '/api/prefs', cookie, { liveOnly: true, pinned: [ulid(1)], locale: 'tr' })
  expect(prefsSchema.parse(await saved.json())).toMatchObject({ liveOnly: true, pinned: [ulid(1)], locale: 'tr' })
  await post(site, '/api/prefs', cookie, { sidebarWidth: 320 })
  const other = await signedIn(site.base, core.rigged)
  expect(other).not.toBe(cookie)
  expect(prefsSchema.parse(await (await get(site, '/api/prefs', other)).json())).toEqual({
    liveOnly: true,
    liveOnlyFolders: {},
    pinned: [ulid(1)],
    locale: 'tr',
    sidebarWidth: 320,
  })
})

test('prefs and folders survive an adapter restart', async () => {
  const first = await up()
  const id = await createFolder(first.site, first.cookie, 'Kept')
  await post(first.site, '/api/prefs', first.cookie, { liveOnly: true, liveOnlyFolders: { [id]: false } })
  await first.site.stop()
  sites.length = 0
  const second = await boot(first.core)
  expect(prefsSchema.parse(await (await get(second.site, '/api/prefs', second.cookie)).json())).toMatchObject({
    liveOnly: true,
    liveOnlyFolders: { [id]: false },
  })
  expect((await foldersOf(second.site, second.cookie)).folders.map((f) => f.name)).toEqual(['Kept'])
})

test('a folder set to show all keeps its setting while the global one is on, and null returns it to inherit', async () => {
  const { site, cookie } = await up()
  const id = await createFolder(site, cookie, 'Chain')
  await post(site, '/api/prefs', cookie, { liveOnly: true, liveOnlyFolders: { [id]: false } })
  expect(prefsSchema.parse(await (await get(site, '/api/prefs', cookie)).json()).liveOnlyFolders).toEqual({ [id]: false })
  await post(site, '/api/prefs', cookie, { liveOnlyFolders: { [id]: null } })
  expect(prefsSchema.parse(await (await get(site, '/api/prefs', cookie)).json()).liveOnlyFolders).toEqual({})
})

test('settings for an unknown folder are ignored and a removed folder loses its setting', async () => {
  const { site, cookie } = await up()
  const id = await createFolder(site, cookie, 'Gone')
  await post(site, '/api/prefs', cookie, { liveOnlyFolders: { [id]: true, ghost: true } })
  expect(prefsSchema.parse(await (await get(site, '/api/prefs', cookie)).json()).liveOnlyFolders).toEqual({ [id]: true })
  expect((await post(site, '/api/folders/remove', cookie, { id })).status).toBe(200)
  expect(prefsSchema.parse(await (await get(site, '/api/prefs', cookie)).json()).liveOnlyFolders).toEqual({})
})

test('prefs and folders reach every open socket and boot carries them', async () => {
  const { core, site, cookie } = await up()
  const other = await signedIn(site.base, core.rigged)
  const one = await openSocket(site, cookie)
  const two = await openSocket(site, other)
  await post(site, '/api/prefs', cookie, { liveOnly: true })
  const id = await createFolder(site, cookie, 'F')
  await placeVia(site, cookie, ulid(4), id, 2)
  await one.waitFor(3)
  await two.waitFor(3)
  for (const client of [one, two]) {
    const kinds = client.frames.map((f) => (f as { kind: string }).kind)
    expect(kinds).toEqual(['prefs', 'folders', 'folders'])
    expect(client.frames[0]).toMatchObject({ prefs: { liveOnly: true } })
    expect(client.frames[2]).toMatchObject({ placements: [{ conversationId: ulid(4), folderId: id, order: 2 }] })
  }
  const snapshot = (await (await get(site, '/api/boot', other)).json()) as { prefs: unknown; folders: unknown[]; placements: unknown[] }
  expect(snapshot.prefs).toMatchObject({ liveOnly: true })
  expect(snapshot.folders).toHaveLength(1)
  expect(snapshot.placements).toHaveLength(1)
  one.ws.close()
  two.ws.close()
})

test('folder routes are post only, reject cycles and bad bodies, and carry muted and hidden', async () => {
  const { site, cookie } = await up()
  expect((await get(site, '/api/folders/create', cookie)).status).toBe(404)
  const a = await createFolder(site, cookie, 'A')
  const b = await createFolder(site, cookie, 'B', a)
  expect((await post(site, '/api/folders/update', cookie, { id: a, parentId: b })).status).toBe(400)
  expect((await post(site, '/api/folders/update', cookie, { id: a, parentId: a })).status).toBe(400)
  expect((await post(site, '/api/folders/update', cookie, { id: 'ghost', name: 'x' })).status).toBe(404)
  expect((await post(site, '/api/folders/create', cookie, { name: 'X', parentId: 'ghost' })).status).toBe(404)
  expect((await post(site, '/api/folders/create', cookie, { name: '', parentId: null })).status).toBe(400)
  expect((await post(site, '/api/folders/update', cookie, { id: a, muted: 'no' })).status).toBe(400)
  expect((await post(site, '/api/folders/update', cookie, { id: a, muted: true, hidden: true, name: 'Renamed' })).status).toBe(200)
  expect((await foldersOf(site, cookie)).folders.find((f) => f.id === a)).toMatchObject({ name: 'Renamed', muted: true, hidden: true })
  expect((await post(site, '/api/folders/update', cookie, { id: a, hidden: false })).status).toBe(200)
  expect((await foldersOf(site, cookie)).folders.find((f) => f.id === a)).toMatchObject({ muted: true, hidden: false })
})

test('topics join folders round trip: place, unplace and remove with children', async () => {
  const { site, cookie } = await up()
  const a = await createFolder(site, cookie, 'A')
  const b = await createFolder(site, cookie, 'B', a)
  expect((await placeVia(site, cookie, ulid(7), b)).status).toBe(200)
  expect((await foldersOf(site, cookie)).placements).toEqual([{ conversationId: ulid(7), folderId: b, order: 0 }])
  expect((await placeVia(site, cookie, ulid(7), 'ghost')).status).toBe(404)
  await post(site, '/api/folders/remove', cookie, { id: b })
  expect((await foldersOf(site, cookie)).placements).toEqual([{ conversationId: ulid(7), folderId: a, order: 0 }])
  expect((await placeVia(site, cookie, ulid(7), null)).status).toBe(200)
  expect((await foldersOf(site, cookie)).placements).toEqual([])
})

test('one arrange call applies every order and placement and pushes exactly one folders frame', async () => {
  const { site, cookie } = await up()
  const a = await createFolder(site, cookie, 'A')
  const b = await createFolder(site, cookie, 'B')
  const c = await createFolder(site, cookie, 'C')
  await placeVia(site, cookie, ulid(1), a, 0)
  const client = await openSocket(site, cookie)
  const response = await post(site, '/api/folders/arrange', cookie, {
    placements: [
      { conversationId: ulid(2), folderId: a, order: 0 },
      { conversationId: ulid(1), folderId: a, order: 1 },
      { conversationId: ulid(3), folderId: null, order: 0 },
    ],
    folders: [
      { id: c, order: 0, parentId: null },
      { id: a, order: 1 },
      { id: b, order: 2, parentId: a },
    ],
  })
  expect(response.status).toBe(200)
  await Bun.sleep(100)
  expect(client.frames.map((f) => (f as { kind: string }).kind)).toEqual(['folders'])
  const state = await foldersOf(site, cookie)
  expect(state.placements).toEqual([
    { conversationId: ulid(2), folderId: a, order: 0 },
    { conversationId: ulid(1), folderId: a, order: 1 },
  ])
  expect(state.folders.map((f) => [f.id, f.order, f.parentId])).toEqual([
    [a, 1, null],
    [b, 2, a],
    [c, 0, null],
  ])
  client.ws.close()
})

test('arrange rejects unknown ids, cycles and bad bodies without changing or pushing anything', async () => {
  const { site, cookie } = await up()
  const a = await createFolder(site, cookie, 'A')
  const b = await createFolder(site, cookie, 'B', a)
  const c = await createFolder(site, cookie, 'C')
  const d = await createFolder(site, cookie, 'D')
  const before = await foldersOf(site, cookie)
  const client = await openSocket(site, cookie)
  const rejected = async (body: unknown): Promise<number> => (await post(site, '/api/folders/arrange', cookie, body)).status
  expect(await rejected({ placements: [{ conversationId: ulid(1), folderId: 'ghost', order: 0 }], folders: [] })).toBe(404)
  expect(await rejected({ placements: [], folders: [{ id: 'ghost', order: 0 }] })).toBe(404)
  expect(await rejected({ placements: [], folders: [{ id: a, order: 0, parentId: 'ghost' }] })).toBe(404)
  expect(await rejected({ placements: [], folders: [{ id: a, order: 0, parentId: b }] })).toBe(400)
  expect(
    await rejected({
      placements: [],
      folders: [
        { id: d, order: 0, parentId: c },
        { id: c, order: 1, parentId: d },
      ],
    }),
  ).toBe(400)
  expect(await rejected({ placements: [{ conversationId: ulid(1), folderId: a, order: 0 }], folders: [{ id: a, order: 5, parentId: a }] })).toBe(400)
  expect(await rejected({ placements: [{ conversationId: 'x', folderId: a, order: 0 }], folders: [] })).toBe(400)
  expect(await rejected({ placements: [], folders: [{ id: a, order: 1.5 }] })).toBe(400)
  expect(await rejected({ placements: [] })).toBe(400)
  expect(await rejected({ placements: [], folders: Array.from({ length: 2001 }, () => ({ id: a, order: 0 })) })).toBe(400)
  expect((await get(site, '/api/folders/arrange', cookie)).status).toBe(404)
  await Bun.sleep(50)
  expect(client.frames).toEqual([])
  expect(await foldersOf(site, cookie)).toEqual(before)
  client.ws.close()
})

test('a successor event files the conversation into the chain folder and is pushed to sockets', async () => {
  const { core, site, cookie } = await up((c) => {
    c.conversations = [conversation(1, { title: 'Demo' }), conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })]
  })
  const client = await openSocket(site, cookie)
  core.emit({ type: 'conversation.opened', conversation: conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) }) })
  await client.waitFor(2)
  const frame = client.frames.find((f) => (f as { kind: string }).kind === 'folders') as { folders: { name: string }[] } | undefined
  expect(frame?.folders.map((f) => f.name)).toEqual(['Demo'])
  const state = await foldersOf(site, cookie)
  expect(state.placements.map((p) => p.conversationId).sort()).toEqual([ulid(1), ulid(2)])
  client.ws.close()
})

test('late successor joins chain when its event comes before and after the predecessor closes', async () => {
  const { core, site, cookie } = await up((c) => {
    c.conversations = [conversation(1, { title: 'Demo' }), conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })]
  })
  core.emit({ type: 'conversation.opened', conversation: conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) }) })
  core.conversations = [
    conversation(1, { title: 'Demo', status: 'closed' }),
    conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) }),
    conversation(3, { title: 'Demo 3', rolledFrom: ulid(2) }),
  ]
  core.emit({ type: 'conversation.closed', conversation: conversation(1, { title: 'Demo', status: 'closed' }) })
  core.emit({ type: 'conversation.opened', conversation: conversation(3, { title: 'Demo 3', rolledFrom: ulid(2) }) })
  for (let i = 0; i < 100 && (await foldersOf(site, cookie)).placements.length < 3; i++) await Bun.sleep(10)
  const state = await foldersOf(site, cookie)
  expect(state.folders).toHaveLength(1)
  expect(new Set(state.placements.map((p) => p.folderId)).size).toBe(1)
  expect(state.placements.map((p) => p.conversationId).sort()).toEqual([ulid(1), ulid(2), ulid(3)])
})

test('restart replays old events without recreating a removed chain folder', async () => {
  const { core, site, cookie } = await up((c) => {
    c.conversations = [conversation(1, { title: 'Demo' }), conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) })]
    c.emit({ type: 'conversation.opened', conversation: conversation(2, { title: 'Demo 2', rolledFrom: ulid(1) }) })
  })
  for (let i = 0; i < 100 && (await foldersOf(site, cookie)).folders.length === 0; i++) await Bun.sleep(10)
  const [chain] = (await foldersOf(site, cookie)).folders
  await post(site, '/api/folders/remove', cookie, { id: chain?.id })
  await site.stop()
  sites.length = 0
  const again = await boot(core)
  await Bun.sleep(100)
  expect((await foldersOf(again.site, again.cookie)).folders).toEqual([])
})

test('a null sidebar width clears the stored width', async () => {
  const { site, cookie } = await up()
  await post(site, '/api/prefs', cookie, { sidebarWidth: 320 })
  const cleared = await post(site, '/api/prefs', cookie, { sidebarWidth: null })
  expect(cleared.status).toBe(200)
  expect(prefsSchema.parse(await cleared.json())).toEqual({ liveOnly: false, liveOnlyFolders: {}, pinned: [] })
})

test('a folder keeps the order it was given, rejects a fractional one, and starts at the end of its siblings', async () => {
  const { site, cookie } = await up()
  const a = await createFolder(site, cookie, 'A')
  expect((await foldersOf(site, cookie)).folders[0]?.order).toBe(0)
  expect((await post(site, '/api/folders/update', cookie, { id: a, order: 1.5 })).status).toBe(400)
  expect((await post(site, '/api/folders/update', cookie, { id: a, order: 3 })).status).toBe(200)
  expect((await foldersOf(site, cookie)).folders.find((f) => f.id === a)).toMatchObject({ name: 'A', order: 3 })
  await post(site, '/api/folders/update', cookie, { id: a, name: 'Renamed' })
  expect((await foldersOf(site, cookie)).folders.find((f) => f.id === a)?.order).toBe(3)
})

test('a new folder goes after the highest order among its siblings only', async () => {
  const { site, cookie } = await up()
  const a = await createFolder(site, cookie, 'A')
  const b = await createFolder(site, cookie, 'B')
  await post(site, '/api/folders/update', cookie, { id: a, order: 7 })
  const c = await createFolder(site, cookie, 'C')
  const child = await createFolder(site, cookie, 'Child', b)
  const orders = Object.fromEntries((await foldersOf(site, cookie)).folders.map((f) => [f.id, f.order]))
  expect(orders).toEqual({ [a]: 7, [b]: 1, [c]: 8, [child]: 0 })
})
