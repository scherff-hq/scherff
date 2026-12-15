import { afterEach, beforeEach, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { call, everythingStored, openDeviceSocket, pairDevice, sites, upSite } from './pair-support'
import { cleanRigs, conversation, message, ulid } from '@scherff/sdk/testing'

let dir = ''
let file = ''
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' })
const TOKEN = 'registration-token-'.repeat(3)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'push-api-'))
  file = join(dir, 'service-account.json')
  writeFileSync(
    file,
    JSON.stringify({ project_id: 'demo', client_email: 'push@demo.example.test', private_key: PRIVATE_PEM, token_uri: 'https://oauth.example.test/token' }),
  )
})

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
  rmSync(dir, { recursive: true, force: true })
})

const reply = (n: number, text: string) => ({ ...message(n, ulid(1), text), author: { kind: 'session' as const }, createdAt: Date.now() })

function fcm() {
  const sends: Record<string, unknown>[] = []
  const fetcher = ((url: string, init: RequestInit) => {
    if (url.startsWith('https://oauth.example.test')) return Promise.resolve(Response.json({ access_token: 'access', expires_in: 3600 }))
    sends.push(JSON.parse(init.body as string) as Record<string, unknown>)
    return Promise.resolve(Response.json({}))
  }) as unknown as typeof fetch
  return { sends, fetcher }
}

async function up(extra: Record<string, unknown> = {}) {
  const push = fcm()
  const site = await upSite({ fcmServiceAccountFile: file, notificationDelaySeconds: 0, ...extra }, { fcmFetch: push.fetcher })
  site.core.conversations = [conversation(1, { title: 'Demo' })]
  const paired = await pairDevice(site, 'Phone')
  return { ...site, paired, push }
}

const post = (site: Awaited<ReturnType<typeof up>>, path: string, body: unknown, bearer = site.paired.bearer) =>
  call(site, `/api/${path}`, { bearer }, { method: 'POST', body: JSON.stringify(body) })

test('a registered device gets the push after the delay and its token is only stored for that device', async () => {
  const site = await up()
  expect((await post(site, 'push/register', { token: TOKEN })).status).toBe(200)
  site.core.emit({ type: 'message.created', message: reply(10, 'Done') })
  for (let i = 0; i < 100 && site.push.sends.length === 0; i++) await Bun.sleep(10)
  expect(site.push.sends[0]).toMatchObject({
    message: { token: TOKEN, data: { type: 'message', conversationId: ulid(1), title: 'Demo', preview: 'Done', totalUnread: '1' } },
  })
  const stored = await everythingStored(site)
  expect(stored).not.toContain('PRIVATE KEY')
})

test('a visible client holds the push back and a hidden one lets it through', async () => {
  const site = await up()
  await post(site, 'push/register', { token: TOKEN })
  const watcher = await pairDevice(site, 'Tablet')
  const socket = await openDeviceSocket(site, watcher)
  await post(site, 'presence', { visible: true }, watcher.bearer)
  site.core.emit({ type: 'message.created', message: reply(10, 'First') })
  await Bun.sleep(150)
  expect(site.push.sends).toEqual([])
  await post(site, 'presence', { visible: false }, watcher.bearer)
  site.core.emit({ type: 'message.created', message: reply(11, 'Second') })
  for (let i = 0; i < 100 && site.push.sends.length === 0; i++) await Bun.sleep(10)
  expect(site.push.sends).toHaveLength(1)
  socket.ws.close()
})

test('reading the conversation sends a clear to the phone', async () => {
  const site = await up()
  await post(site, 'push/register', { token: TOKEN })
  site.core.emit({ type: 'message.created', message: reply(10, 'Done') })
  for (let i = 0; i < 100 && site.push.sends.length === 0; i++) await Bun.sleep(10)
  site.core.readState = [{ conversationId: ulid(1), readUpTo: ulid(10), unread: 0 }]
  site.core.emit({ type: 'conversation.read', conversationId: ulid(1), messageId: ulid(10) })
  for (let i = 0; i < 100 && site.push.sends.length < 2; i++) await Bun.sleep(10)
  expect(site.push.sends[1]).toMatchObject({ message: { token: TOKEN, data: { type: 'clear', conversationId: ulid(1), totalUnread: '0' } } })
})

test('only a paired device may register, a short token is refused and unregistering or revoking forgets the token', async () => {
  const site = await up()
  expect((await call(site, '/api/push/register', { cookie: site.cookie }, { method: 'POST', body: JSON.stringify({ token: TOKEN }) })).status).toBe(403)
  expect((await post(site, 'push/register', { token: 'short' })).status).toBe(400)
  await post(site, 'push/register', { token: TOKEN })
  expect(await site.core.rigged.ctx.kv.list('push:')).toHaveLength(1)
  await post(site, 'push/unregister', {})
  expect(await site.core.rigged.ctx.kv.list('push:')).toHaveLength(0)
  await post(site, 'push/register', { token: TOKEN })
  await call(site, '/api/devices/revoke', { cookie: site.cookie }, { method: 'POST', body: JSON.stringify({ id: site.paired.id }) })
  await Bun.sleep(30)
  expect(await site.core.rigged.ctx.kv.list('push:')).toHaveLength(0)
})

test('nothing is sent without a service account file', async () => {
  const push = fcm()
  const site = await upSite({ notificationDelaySeconds: 0 }, { fcmFetch: push.fetcher })
  site.core.conversations = [conversation(1, { title: 'Demo' })]
  const paired = await pairDevice(site, 'Phone')
  await call(site, '/api/push/register', { bearer: paired.bearer }, { method: 'POST', body: JSON.stringify({ token: TOKEN }) })
  site.core.emit({ type: 'message.created', message: reply(10, 'Done') })
  await Bun.sleep(150)
  expect(push.sends).toEqual([])
})
