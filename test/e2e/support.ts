import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentConfigSchema, createAgent, encodeCwd, HOOK_TOKEN_HEADER, hookToken, localEndpoint, READY_NEEDLE, sessionName } from '@scherff/agent'
import type { Agent, AgentConfig, AgentRuntime, Exec } from '@scherff/agent'
import { alarmsConfigSchema, createCore, jobsConfigSchema, retentionConfigSchema } from '@scherff/core'
import type { Clock, Core, HubConfig } from '@scherff/core'
import type { Action, Adapter, Conversation, CoreEvent, IntentResult, Message } from '@scherff/sdk'
import { FakeAdapter } from '../../packages/core/test/support/fake-adapter'
import { until } from '../../packages/core/test/support/helpers'
import type { StoreEnv } from '../../packages/core/test/support/stores'
import { shortDir } from '../../packages/agent/test/support/sessions'

export const WRAPPER = '/opt/fake/claude-scherff'
export const SID = '7d3f1c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'

export function hubConfig(env: StoreEnv, over: Partial<HubConfig> = {}): HubConfig {
  return {
    port: 0,
    hostname: '127.0.0.1',
    path: '/agent',
    locale: 'en',
    database: { url: env.url },
    pluginSessionStartTimeoutSeconds: 300,
    machineGraceSeconds: 60,
    queue: { maxEntries: 10, previewChars: 80 },
    quota: { warnPercent: 80, criticalPercent: 95 },
    retention: retentionConfigSchema.parse({}),
    alarms: alarmsConfigSchema.parse({}),
    jobs: jobsConfigSchema.parse({}),
    adapters: [],
    plugins: [],
    ...over,
  }
}

interface Bridge {
  ws: WebSocket
  got: Record<string, unknown>[]
  tag: string
  pid: number
}

export interface AgentRig {
  agent: Agent
  home: string
  projectsDir: string
  userHome: string
  execs: string[][]
  bridges: Map<string, Bridge>
  config: AgentConfig
  bridge(tag: string, cwd: string, pid: number, extra?: object): Promise<Bridge>
  hook(body: object): Promise<unknown>
  transcript(cwd: string, sessionId?: string): string
  stop(): Promise<void>
}

export interface AgentOptions {
  id: string
  name: string
  token: string
  port: number
  favorites?: AgentConfig['favorites']
  home?: string
  root?: string
  rollover?: AgentConfig['rollover']
  onLaunch?: (tag: string, cwd: string) => void
  config?: Record<string, unknown>
  savedConfig?: boolean
  runtime?: AgentRuntime
  exec?: (fake: Exec) => Exec
}

function fakeExec(
  id: string,
  execs: string[][],
  bridges: Map<string, Bridge>,
  onLaunch: AgentOptions['onLaunch'],
): (cmd: string[]) => Promise<{ code: number; out: string }> {
  const byName = (name: string | undefined) => [...bridges.values()].find((b) => name === `=${sessionName('scherff-', b.tag)}`)
  return (cmd) => {
    execs.push(cmd)
    if (cmd[0] !== 'tmux') {
      return Promise.resolve(cmd[1] === 'auth' ? { code: 0, out: JSON.stringify({ loggedIn: true, email: `${id}@example.com` }) } : { code: 0, out: '' })
    }
    if (cmd[1] === 'list-sessions') return Promise.resolve({ code: 1, out: '' })
    if (cmd[1] === 'capture-pane') return Promise.resolve({ code: 0, out: READY_NEEDLE })
    if (cmd[1] === 'list-panes') {
      const b = byName(cmd[4])
      return Promise.resolve(b ? { code: 0, out: `${String(b.pid)} ${WRAPPER} --resume` } : { code: 1, out: '' })
    }
    if (cmd[1] === 'new-session') {
      const tag = cmd.find((part) => part.startsWith('SCHERFF_TAG='))?.slice('SCHERFF_TAG='.length)
      const cwd = cmd[cmd.indexOf('-c') + 1]
      if (tag !== undefined && cwd !== undefined) onLaunch?.(tag, cwd)
    }
    if (cmd[1] === 'kill-session') {
      const b = byName(cmd[3])
      b?.ws.close()
      return Promise.resolve({ code: b ? 0 : 1, out: '' })
    }
    return Promise.resolve({ code: 0, out: '' })
  }
}

async function openBridge(url: string, bridges: Map<string, Bridge>, tag: string, cwd: string, pid: number, extra: object): Promise<Bridge> {
  const ws = new WebSocket(url)
  const b: Bridge = { ws, got: [], tag, pid }
  ws.onmessage = (e) => {
    b.got.push(JSON.parse(String(e.data)) as Record<string, unknown>)
  }
  await new Promise<void>((ok, fail) => {
    ws.onopen = () => {
      ok()
    }
    ws.onerror = () => {
      fail(new Error('bridge ws error'))
    }
  })
  ws.send(JSON.stringify({ type: 'hello', tag, cwd, branch: 'main', pid, ...extra }))
  bridges.set(tag, b)
  return b
}

export async function startAgent(o: AgentOptions, track: (stop: () => Promise<void> | void) => void): Promise<AgentRig> {
  const home = o.home ?? shortDir()
  const root = o.root ?? shortDir()
  const userHome = join(root, 'home')
  const projectsDir = join(userHome, '.claude', 'projects')
  mkdirSync(projectsDir, { recursive: true })
  const execs: string[][] = []
  const bridges = new Map<string, Bridge>()
  const config = agentConfigSchema.parse({
    hubUrl: `ws://127.0.0.1:${String(o.port)}/agent`,
    machineId: o.id,
    token: o.token,
    name: o.name,
    favorites: o.favorites ?? [],
    ...(o.rollover === undefined ? {} : { rollover: o.rollover }),
    ...o.config,
  })
  if (o.savedConfig === true && !existsSync(join(home, 'agent.json'))) writeFileSync(join(home, 'agent.json'), JSON.stringify(config), { mode: 0o600 })
  const fake = fakeExec(o.id, execs, bridges, o.onLaunch)
  const exec = o.exec === undefined ? fake : o.exec(fake)
  const agent = createAgent({ config, home, plugins: [], runtime: { exec, projectsDir, userHome, wrapperPath: WRAPPER, ...o.runtime } })
  await agent.start()
  track(() => agent.stop())
  const ep = localEndpoint(home)
  return {
    agent,
    home,
    projectsDir,
    userHome,
    execs,
    bridges,
    config,
    stop: () => agent.stop(),
    async bridge(tag, cwd, pid, extra = {}) {
      const b = await openBridge(ep.bridgeUrl, bridges, tag, cwd, pid, extra)
      track(() => {
        b.ws.close()
      })
      return b
    },
    async hook(body) {
      const res = await fetch('http://localhost/hook', {
        method: 'POST',
        body: JSON.stringify(body),
        unix: ep.socketPath,
        headers: { [HOOK_TOKEN_HEADER]: hookToken(home) },
      })
      return (await res.json()) as unknown
    },
    transcript: (cwd, sessionId = SID) => join(projectsDir, encodeCwd(cwd), `${sessionId}.jsonl`),
  }
}

export const userLine = (text: string, cwd: string): string => JSON.stringify({ type: 'user', cwd, sessionId: SID, message: { role: 'user', content: text } })

export const assistantLine = (text: string, cwd: string): string =>
  JSON.stringify({ type: 'assistant', cwd, sessionId: SID, message: { role: 'assistant', content: [{ type: 'text', text }] } })

export const heavyLine = (cwd: string, tokens: number): string =>
  JSON.stringify({
    type: 'assistant',
    cwd,
    sessionId: SID,
    message: { role: 'assistant', content: [{ type: 'text', text: 'a long answer' }], usage: { input_tokens: tokens } },
  })

export function seedTranscript(path: string, lines: string[]): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `${lines.join('\n')}\n`)
}

export function appendTranscript(path: string, lines: string[]): void {
  appendFileSync(path, `${lines.join('\n')}\n`)
}

export interface World {
  core: Core
  adapter: FakeAdapter
  port: number
  home: string
  track: (stop: () => Promise<void> | void) => void
  machine(name: string): Promise<{ id: string; token: string }>
  agent(name: string, over?: Partial<AgentOptions>): Promise<AgentRig>
  conversations(): Promise<Conversation[]>
  conversationOf(machineId: string, sessionId?: string): Promise<Conversation>
  messages(conversationId: string): Promise<Message[]>
  events(type?: CoreEvent['type']): CoreEvent[]
  act(action: Action): Promise<IntentResult>
  openSession(
    rig: AgentRig,
    tag: string,
    cwd: string,
    extra?: object,
  ): Promise<{ bridge: Bridge; conversation: Conversation; base: Record<string, unknown>; path: string }>
  stop(): Promise<void>
}

export async function world(
  env: StoreEnv,
  over: { config?: Partial<HubConfig>; adapters?: Adapter[]; allowLoopbackHttp?: boolean; clock?: Clock } = {},
): Promise<World> {
  const adapter = new FakeAdapter('fake')
  const { config, adapters = [], ...rest } = over
  const core = createCore({ home: env.home, config: hubConfig(env, config), adapters: [adapter, ...adapters], ...rest })
  const stops: (() => Promise<void> | void)[] = []
  const track = (stop: () => Promise<void> | void): void => {
    stops.push(stop)
  }
  const { port } = await core.start()
  const ctx = () => {
    if (adapter.ctx === undefined) throw new Error('adapter not started')
    return adapter.ctx
  }
  const w: World = {
    core,
    adapter,
    port,
    home: env.home,
    track,
    machine: (name) => core.machines.add(name),
    async agent(name, over = {}) {
      const issued = await core.machines.add(name)
      return startAgent({ id: issued.id, name, token: issued.token, port, ...over }, track)
    },
    conversations: () => ctx().conversations(),
    async conversationOf(machineId, sessionId = SID) {
      let found: Conversation | undefined
      await until(async () => {
        found = (await ctx().conversations()).find((c) => c.kind === 'session' && c.machineId === machineId && c.sessionId === sessionId)
        return found !== undefined
      })
      if (found === undefined) throw new Error('no conversation')
      return found
    },
    messages: (id) => ctx().messages(id, { limit: 200 }),
    events: (type) => adapter.events.filter((e) => type === undefined || e.type === type),
    act: (action) => ctx().send({ type: 'perform', action }),
    async openSession(rig, tag, cwd, extra = {}) {
      const path = rig.transcript(cwd)
      seedTranscript(path, [userLine('before', cwd), assistantLine('earlier answer', cwd)])
      const bridge = await rig.bridge(tag, cwd, 4242, extra)
      const base = { tag, pid: 4242, session_id: SID, cwd, transcript_path: path }
      await rig.hook({ ...base, hook_event_name: 'SessionStart', source: 'startup' })
      const conversation = await w.conversationOf(rig.config.machineId)
      return { bridge, conversation, base, path }
    },
    async stop() {
      for (const stop of stops.splice(0).reverse()) await stop()
      await core.stop()
    },
  }
  return w
}
