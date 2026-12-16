import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { createAdapter } from '@scherff/adapter-web'
import { bootSchema, foldersStateSchema, messagesResponseSchema, socketFrameSchema } from '@scherff/adapter-web/api'
import type { SocketFrame } from '@scherff/adapter-web/api'
import { createCore } from '@scherff/core'
import type { Adapter } from '@scherff/sdk'
import { runCli } from '../../packages/adapter-web/src/cli'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import type { StoreEnv } from '../../packages/core/test/support/stores'
import { cleanupDirs } from '../../packages/agent/test/support/sessions'
import { appendTranscript, heavyLine, hubConfig, seedTranscript, userLine, world } from './support'
import type { AgentRig, World } from './support'

const ORIGIN = 'http://127.0.0.1'
const PASSWORD = 'correct horse battery staple'
const CWD = '/x/demo'
const SID2 = '8e4a2d3b-6c7f-4a91-8b2c-3d4e5f6a7b8c'

interface Web {
  adapter: Adapter
  base(): string
}

function webAdapter(): Web {
  const inner = createAdapter({ port: 0, publicOrigin: ORIGIN, otaAdminPort: 0 })
  let port = 0
  return {
    adapter: {
      id: 'web',
      start: (ctx) =>
        inner.start({
          ...ctx,
          log: (entry) => {
            const logged = entry.data?.port
            if (entry.message === 'web adapter listening' && typeof logged === 'number') port = logged
            ctx.log(entry)
          },
        }),
      stop: () => inner.stop(),
    },
    base: () => `http://127.0.0.1:${String(port)}`,
  }
}

async function setPassword(home: string): Promise<void> {
  const lines: string[] = []
  const code = await runCli(
    ['password'],
    { SCHERFF_HUB_DIR: home },
    { out: (l) => lines.push(l), err: (l) => lines.push(l), readStdin: () => Promise.resolve(PASSWORD) },
  )
  expect({ code, lines }).toEqual({ code: 0, lines: ['Password set; every web session is signed out'] })
}

async function login(base: string): Promise<string> {
  const response = await fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  })
  expect(response.status).toBe(303)
  return (response.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
}

interface Client {
  frames: SocketFrame[]
  ws: WebSocket
}

async function openSocket(base: string, cookie: string, since?: number): Promise<Client> {
  const query = since === undefined ? '' : `?since=${String(since)}`
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws${query}`, { headers: { cookie, origin: ORIGIN } } as never)
  const frames: SocketFrame[] = []
  ws.onmessage = (m) => {
    frames.push(socketFrameSchema.parse(JSON.parse(String(m.data))))
  }
  await new Promise<void>((ok, fail) => {
    ws.onopen = () => {
      ok()
    }
    ws.onerror = () => {
      fail(new Error('socket failed'))
    }
  })
  return { frames, ws }
}

const seqs = (client: Client): number[] => client.frames.flatMap((f) => (f.kind === 'event' ? [f.event.seq] : []))

function get(base: string, cookie: string, path: string): Promise<Response> {
  return fetch(`${base}${path}`, { headers: { cookie } })
}

function post(base: string, cookie: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function boot(base: string, cookie: string) {
  return bootSchema.parse(await (await get(base, cookie, '/api/boot')).json())
}

async function messagesOf(base: string, cookie: string, conversationId: string) {
  return messagesResponseSchema.parse(await (await get(base, cookie, `/api/messages?conversation=${conversationId}`)).json()).messages
}

async function launchedSuccessor(rig: () => AgentRig | undefined, tag: string, cwd: string): Promise<void> {
  const agent = rig()
  if (agent === undefined) throw new Error('agent not started')
  seedTranscript(agent.transcript(cwd, SID2), [userLine('note', cwd)])
  await agent.bridge(tag, cwd, 5151, { name: 'base 2' })
  await agent.hook({
    tag,
    pid: 5151,
    session_id: SID2,
    cwd,
    transcript_path: agent.transcript(cwd, SID2),
    hook_event_name: 'SessionStart',
    source: 'startup',
  })
}

async function permissionButton(base: string, cookie: string, conversationId: string) {
  let found: string | undefined
  await until(async () => {
    for (const message of await messagesOf(base, cookie, conversationId)) {
      if (message.blocks.some((b) => b.type === 'permission')) {
        found = message.actions.flat().find((b) => b.action.type === 'permission.verdict' && b.action.verdict === 'allow')?.id
      }
    }
    return found !== undefined
  })
  if (found === undefined) throw new Error('no allow button')
  return found
}

interface Restarted {
  base: string
  client: Client
  stop(): Promise<void>
}

async function restart(env: StoreEnv, cookie: string, since: number): Promise<Restarted> {
  const web = webAdapter()
  const core = createCore({ home: env.home, config: hubConfig(env), adapters: [web.adapter] })
  await core.start()
  const client = await openSocket(web.base(), cookie, since)
  return {
    base: web.base(),
    client,
    async stop() {
      client.ws.close()
      await core.stop()
    },
  }
}

interface Panel {
  w: World
  base: string
  cookie: string
  rig: AgentRig
  launched(): Promise<void> | undefined
}

async function withPanel(env: StoreEnv, fn: (panel: Panel) => Promise<void>): Promise<void> {
  const web = webAdapter()
  const holder: { rig?: AgentRig; launched?: Promise<void> } = {}
  const w = await world(env, { adapters: [web.adapter] })
  try {
    await setPassword(env.home)
    const base = web.base()
    expect((await fetch(`${base}/api/boot`)).status).toBe(401)
    const cookie = await login(base)
    const rig = await w.agent('MacBook', {
      rollover: { thresholdTokens: 1_000_000, helloTimeoutMs: 5000 },
      onLaunch: (tag, cwd) => {
        holder.launched = launchedSuccessor(() => holder.rig, tag, cwd)
      },
    })
    holder.rig = rig
    await fn({ w, base, cookie, rig, launched: () => holder.launched })
  } finally {
    await w.stop()
    cleanupDirs()
  }
}

async function idle(panel: Panel, conversationId: string): Promise<void> {
  await until(async () => (await panel.w.adapter.ctx?.dashboard())?.sessions.some((s) => s.conversationId === conversationId && s.status === 'idle') === true)
}

eachStore('a signed in panel sends a message to the bridge once and answers a permission over the API while a socket watches', async (env) => {
  await withPanel(env, async (panel) => {
    const { w, base, cookie, rig } = panel
    const { conversation, bridge } = await w.openSession(rig, 't1', CWD, { name: 'base' })
    await idle(panel, conversation.id)
    const live = await openSocket(base, cookie)
    const sent = await post(base, cookie, '/api/intent', { type: 'userMessage', conversationId: conversation.id, text: 'run the tests' })
    expect(await sent.json()).toMatchObject({ ok: true })
    await until(() => bridge.got.length === 1)
    expect(bridge.got[0]).toEqual({ type: 'inbound', text: 'run the tests' })
    await until(() => live.frames.some((f) => f.kind === 'event' && f.event.type === 'message.created'))
    const created = live.frames.flatMap((f) =>
      f.kind === 'event' && f.event.type === 'message.created' && f.event.message.blocks.some((b) => b.type === 'markdown' && b.text === 'run the tests')
        ? [f.event.seq]
        : [],
    )
    expect(created).toHaveLength(1)
    bridge.ws.send(JSON.stringify({ type: 'permission_request', request_id: 'perm1', tool_name: 'Bash', description: 'bun test', input_preview: 'bun test' }))
    const allow = await permissionButton(base, cookie, conversation.id)
    expect(await (await post(base, cookie, '/api/intent', { type: 'invokeAction', actionId: allow })).json()).toEqual({ ok: true })
    await until(() => bridge.got.some((m) => m.type === 'verdict'))
    expect(bridge.got.find((m) => m.type === 'verdict')).toEqual({ type: 'verdict', request_id: 'perm1', behavior: 'allow' })
    live.ws.close()
  })
})

eachStore('a rollover through the agent shows as base then base 2 in one chain folder', async (env) => {
  await withPanel(env, async (panel) => {
    const { w, base, cookie, rig } = panel
    const { conversation, bridge, base: hookBase, path } = await w.openSession(rig, 't1', CWD, { name: 'base' })
    appendTranscript(path, [heavyLine(CWD, 2_000_000)])
    await rig.hook({ ...hookBase, hook_event_name: 'Stop' })
    const notePath = join(rig.home, 'handoff', 't1.md')
    mkdirSync(join(rig.home, 'handoff'), { recursive: true })
    writeFileSync(notePath, 'where things stand')
    bridge.ws.send(JSON.stringify({ type: 'handoff', id: 'h1', notePath }))
    await until(async () => (await boot(base, cookie)).conversations.filter((c) => c.kind === 'session').length === 2)
    await panel.launched()
    await until(async () => {
      const state = foldersStateSchema.parse(await (await get(base, cookie, '/api/folders')).json())
      const folder = state.folders.find((f) => f.chainRoot === conversation.id)
      return folder !== undefined && state.placements.filter((p) => p.folderId === folder.id).length === 2
    })
    await until(async () => (await boot(base, cookie)).conversations.find((c) => c.id === conversation.id)?.status === 'closed')
    const after = await boot(base, cookie)
    expect(after.conversations.find((c) => c.id === conversation.id)).toMatchObject({ title: 'base', status: 'closed' })
    expect(after.conversations.find((c) => c.rolledFrom === conversation.id)).toMatchObject({ title: 'base 2', status: 'open', sessionId: SID2 })
  })
})

eachStore('after the core stops and starts the client catches up with since and sees only what it missed', async (env) => {
  await withPanel(env, async (panel) => {
    const { w, base, cookie, rig } = panel
    const { conversation } = await w.openSession(rig, 't1', CWD, { name: 'base' })
    await idle(panel, conversation.id)
    const live = await openSocket(base, cookie)
    await post(base, cookie, '/api/intent', { type: 'userMessage', conversationId: conversation.id, text: 'before the restart' })
    await until(() => live.frames.some((f) => f.kind === 'event' && f.event.type === 'message.created'))
    const seen = Math.max(...seqs(live))
    const last = (await messagesOf(base, cookie, conversation.id)).at(-1)
    if (last === undefined) throw new Error('no message to mark')
    live.ws.close()
    await w.core.stop()
    const second = await restart(env, cookie, seen)
    try {
      const reopened = await boot(second.base, cookie)
      expect(reopened.conversations.map((c) => c.id)).toContain(conversation.id)
      expect(reopened.seq).toBeGreaterThanOrEqual(seen)
      const mark = await post(second.base, cookie, '/api/intent', { type: 'readMark', conversationId: conversation.id, messageId: last.id })
      expect(await mark.json()).toEqual({ ok: true })
      await until(() => second.client.frames.some((f) => f.kind === 'event' && f.event.type === 'conversation.read'))
      const caught = seqs(second.client)
      expect(caught.every((n) => n > seen)).toBe(true)
      expect(caught).toEqual([...caught].sort((a, b) => a - b))
      expect(second.client.frames.some((f) => f.kind === 'event' && f.event.type === 'resync')).toBe(false)
    } finally {
      await second.stop()
    }
  })
})
