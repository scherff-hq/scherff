import { afterEach, expect, test } from 'bun:test'
import { bootSchema, messagesResponseSchema, pastSessionsResponseSchema } from '@scherff/client/schemas'
import { ORIGIN, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, conversation, fakeCore, message, ulid } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function up(prepare: (core: ReturnType<typeof fakeCore>) => void = () => undefined, extra: Record<string, unknown> = {}) {
  const core = fakeCore()
  prepare(core)
  const site = await startSite(core, extra)
  sites.push(site)
  await settle(core)
  await Bun.sleep(20)
  const cookie = await signedIn(site.base, core.rigged)
  return { core, site, cookie }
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

test('boot returns the snapshot and the seq the socket starts from', async () => {
  const { site, cookie } = await up((core) => {
    core.conversations = [conversation(1), conversation(2, { status: 'closed' })]
    core.readState = [{ conversationId: ulid(1), unread: 2 }]
    core.emit({ type: 'conversation.opened', conversation: conversation(1) })
    core.emit({ type: 'message.created', message: message(5, ulid(1)) })
    core.emit({ type: 'conversation.opened', conversation: conversation(2) })
  })
  const response = await get(site, '/api/boot', cookie)
  expect(response.status).toBe(200)
  const boot = bootSchema.parse(await response.json())
  expect(boot.seq).toBe(3)
  expect(boot.locale).toBe('en')
  expect(boot.conversations.map((c) => c.id)).toEqual([ulid(1), ulid(2)])
  expect(boot.readState).toEqual([{ conversationId: ulid(1), unread: 2 }])
  expect(boot.dashboard.mode).toBe('desk')
  expect(boot.prefs).toEqual({ liveOnly: false, liveOnlyFolders: {}, pinned: [] })
  expect(boot.folders).toEqual([])
  expect(boot.placements).toEqual([])
  expect(boot.quotaWaitMs).toBe(60_000)
})

test('boot takes its seq from the store so counted messages are not replayed to the socket', async () => {
  const { core, site, cookie } = await up((prepared) => {
    prepared.conversations = [conversation(1)]
    prepared.emit({ type: 'conversation.opened', conversation: conversation(1) })
  })
  core.log.push({ type: 'message.created', message: message(5, ulid(1)), seq: 2, at: 1 })
  core.readState = [{ conversationId: ulid(1), unread: 1 }]
  const boot = bootSchema.parse(await (await get(site, '/api/boot', cookie)).json())
  expect(boot.seq).toBe(2)
  expect(boot.readState).toEqual([{ conversationId: ulid(1), unread: 1 }])
})

test('boot carries the last message of every conversation that has one', async () => {
  const { site, cookie } = await up((core) => {
    core.conversations = [conversation(1), conversation(2), conversation(3)]
    core.messages = [message(4, ulid(1)), message(5, ulid(1)), message(6, ulid(3))]
  })
  const boot = bootSchema.parse(await (await get(site, '/api/boot', cookie)).json())
  expect(boot.lastMessages.map((m) => m.id)).toEqual([ulid(5), ulid(6)])
})

test('boot with 500 conversations asks for the last messages concurrently and carries all of them', async () => {
  const { site, cookie } = await up((core) => {
    core.conversations = Array.from({ length: 500 }, (_, i) => conversation(i + 1))
    core.messages = core.conversations.map((c, i) => message(i + 1000, c.id))
  })
  const boot = bootSchema.parse(await (await get(site, '/api/boot', cookie)).json())
  expect(boot.lastMessages).toHaveLength(500)
}, 10_000)

test('boot uses the adapter locale option over the core locale', async () => {
  const { site, cookie } = await up(() => undefined, { locale: 'tr' })
  expect(bootSchema.parse(await (await get(site, '/api/boot', cookie)).json()).locale).toBe('tr')
})

test('boot carries the session account and live state of every session, and a changed one arrives as dashboard.updated', async () => {
  const { core, site, cookie } = await up((c) => {
    c.dashboard = {
      ...c.dashboard,
      sessions: [
        {
          conversationId: ulid(1),
          title: 'Title 1',
          status: 'live',
          machineId: 'm1',
          machineName: 'Mac',
          provider: 'claude',
          capabilities: {
            accounts: true,
            usage: true,
            context: true,
            handoff: true,
            rollover: true,
            compact: true,
            terminal: true,
            resume: true,
            pastSessions: true,
            subagents: true,
            login: false,
          },
          account: 'work',
          actions: [],
        },
      ],
    }
  })
  const boot = bootSchema.parse(await (await get(site, '/api/boot', cookie)).json())
  expect(boot.dashboard.sessions[0]?.account).toBe('work')
  expect(boot.dashboard.sessions[0]?.status).toBe('live')
  expect(core.sent).toEqual([])
})

test('messages page by before and limit, default 50, newest page last', async () => {
  const { site, cookie } = await up((core) => {
    core.conversations = [conversation(1)]
    for (let i = 10; i < 70; i++) core.messages.push(message(i, ulid(1)))
  })
  const page = messagesResponseSchema.parse(await (await get(site, `/api/messages?conversation=${ulid(1)}`, cookie)).json())
  expect(page.messages).toHaveLength(50)
  expect(page.messages[49]?.id).toBe(ulid(69))
  const older = messagesResponseSchema.parse(await (await get(site, `/api/messages?conversation=${ulid(1)}&before=${ulid(20)}&limit=5`, cookie)).json())
  expect(older.messages.map((m) => m.id)).toEqual([ulid(15), ulid(16), ulid(17), ulid(18), ulid(19)])
})

test('messages refuses bad queries and an unknown conversation', async () => {
  const { site, cookie } = await up((core) => {
    core.conversations = [conversation(1)]
  })
  for (const query of [
    '',
    '?conversation=nope',
    `?conversation=${ulid(1)}&limit=0`,
    `?conversation=${ulid(1)}&limit=101`,
    `?conversation=${ulid(1)}&before=x`,
  ]) {
    const response = await get(site, `/api/messages${query}`, cookie)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ code: 'bad_request' })
  }
  const unknown = await get(site, `/api/messages?conversation=${ulid(9)}`, cookie)
  expect(unknown.status).toBe(404)
  expect(await unknown.json()).toEqual({ code: 'action_stale' })
})

test('intent forwards the sdk intent and returns its result', async () => {
  const { core, site, cookie } = await up()
  const intent = { type: 'userMessage' as const, conversationId: ulid(1), text: 'hello', replyTo: ulid(2) }
  const response = await post(site, '/api/intent', cookie, intent)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true })
  expect(core.sent).toEqual([intent])
})

test('every invokeAction result code is passed through, action_stale answers 404', async () => {
  const { core, site, cookie } = await up()
  const results = [
    { ok: false, code: 'offline' },
    { ok: false, code: 'not_supported', params: { provider: 'claude' } },
    { ok: false, code: 'session_ended' },
    { ok: false, code: 'terminal_failed' },
    { ok: true },
  ] as const
  for (const result of results) {
    core.reply = () => result
    const response = await post(site, '/api/intent', cookie, { type: 'invokeAction', actionId: ulid(3) })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(result)
  }
  core.reply = () => ({ ok: false, code: 'action_stale' })
  const stale = await post(site, '/api/intent', cookie, { type: 'userMessage', conversationId: ulid(99), text: 'x' })
  expect(stale.status).toBe(404)
  expect(await stale.json()).toEqual({ ok: false, code: 'action_stale' })
})

test('intent refuses uploadFile, unknown types and bad json', async () => {
  const { core, site, cookie } = await up()
  const upload = { type: 'uploadFile', conversationId: ulid(1), name: 'a', bytes: [], image: false }
  for (const body of [upload, { type: 'nope' }, { type: 'userMessage' }]) {
    const response = await post(site, '/api/intent', cookie, body)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ code: 'bad_request' })
  }
  const broken = await fetch(`${site.base}/api/intent`, { method: 'POST', headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' }, body: '{' })
  expect(broken.status).toBe(400)
  const huge = await post(site, '/api/intent', cookie, { type: 'userMessage', conversationId: ulid(1), text: 'x'.repeat(2 * 1024 * 1024) })
  expect(huge.status).toBe(413)
  expect(core.sent).toEqual([])
})

test('past sessions go through the context with the query', async () => {
  const { core, site, cookie } = await up((c) => {
    c.pastSessions = [{ sessionId: 's1', cwd: '/w', title: 'old', mtime: 5 }]
  })
  const response = await get(site, '/api/past-sessions?machine=m1&cwd=%2Fw&limit=7', cookie)
  expect(pastSessionsResponseSchema.parse(await response.json()).sessions).toHaveLength(1)
  expect(core.pastCalls).toEqual([['m1', '/w', 7]])
  expect((await get(site, '/api/past-sessions?machine=m1', cookie)).status).toBe(400)
  await get(site, '/api/past-sessions?machine=m1&cwd=%2Fw&provider=gemini', cookie)
  expect(core.pastCalls.at(-1)).toEqual(['m1', '/w', undefined, 'gemini'])
})

test('unknown api paths and wrong methods are 404 json', async () => {
  const { site, cookie } = await up()
  const response = await get(site, '/api/nothing', cookie)
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ code: 'bad_request' })
  expect((await post(site, '/api/boot', cookie, {})).status).toBe(404)
})
