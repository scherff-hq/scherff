import type { AgentError, AgentToBridge, AgentToHub, HookEvent, HubSide, MirrorEvent, ResultMessage, SessionInfo } from '@scherff/protocol'
import { memoryTransportPair } from '@scherff/protocol'
import { AgentCore, type Account, type AgentCoreDeps, type LoginEvents, type RemoveResult } from '../../src/index'

export class ManualClock {
  t = 1_000
  private seq = 0
  timers = new Map<number, { at: number; fn: () => void }>()
  now = () => this.t
  setTimeout(fn: () => void, ms: number): number {
    this.seq += 1
    this.timers.set(this.seq, { at: this.t + ms, fn })
    return this.seq
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number)
  }
  advance(ms: number): void {
    this.t += ms
    for (const [id, timer] of [...this.timers]) {
      if (timer.at <= this.t) {
        this.timers.delete(id)
        timer.fn()
      }
    }
  }
}

export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export async function ticks(count: number): Promise<void> {
  for (let i = 0; i < count; i++) await tick()
}

export const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  tag: 'tag-1',
  provider: 'claude',
  sessionId: 'sid-1',
  cwd: '/x/demo',
  status: 'idle',
  connected: true,
  lastSeen: 1,
  pid: 42,
  account: 'default',
  ...over,
})

export const hook = (over: Partial<HookEvent> = {}): HookEvent => ({
  tag: 'tag-1',
  hook_event_name: 'PreToolUse',
  session_id: 'sid-1',
  cwd: '/x/demo',
  tool_name: 'AskUserQuestion',
  tool_input: { questions: [{ question: 'Q?', options: [] }] },
  ...over,
})

export const frameBytes = (m: unknown): number => Buffer.byteLength(JSON.stringify(m), 'utf8')

export class Fakes {
  calls: unknown[][] = []
  sessions: SessionInfo[] = [session()]
  accounts: Account[] = [
    { id: 'default', isDefault: true, email: 'a@x' },
    { id: 'h2', isDefault: false, dir: '/acc/h2', email: 'b@x' },
  ]
  favorites = [{ label: 'demo', path: '/x/demo', repo: 'git@x:demo.git' }]
  missing = new Set<string>()
  stored: Record<string, string> = { 'sid-old': '/x/old' }
  bridgeUp = true
  hosted = true
  failStop = false
  failResume = false
  failStart = false
  newTag = 'new-tag'
  closeOk: boolean | undefined
  onClose: (() => void) | undefined
  flowId: string | undefined
  loginUrl: string | undefined
  loginEvents: LoginEvents | undefined
  removeResult: RemoveResult = 'removed'
  drained: MirrorEvent[] = []

  called(name: string): unknown[][] {
    return this.calls.filter((c) => c[0] === name)
  }

  deps(clock: ManualClock, over: Partial<AgentCoreDeps> = {}): AgentCoreDeps {
    let ids = 0
    const currentFlow = () => this.flowId
    const waitingUrl = () => this.loginUrl
    return {
      machineId: 'mac',
      name: 'MacBook',
      version: '0.1.0',
      alarmReplyTimeoutMs: 30_000,
      favorites: () => this.favorites,
      isFolder: (path) => !this.missing.has(path),
      sessions: () => this.sessions,
      accounts: () => this.accounts,
      storedCwd: (sid) => this.stored[sid],
      sendToBridge: (tag: string, msg: AgentToBridge) => {
        this.calls.push(['bridge', tag, msg])
        return this.bridgeUp
      },
      markBusy: (tag) => this.calls.push(['busy', tag]),
      markIdle: (tag) => this.calls.push(['idle', tag]),
      setAccountForSession: (sid, acc) => this.calls.push(['setAccount', sid, acc]),
      launcher: {
        startNew: (cwd, name, acc, model) => {
          this.calls.push(model === undefined ? ['startNew', cwd, name, acc] : ['startNew', cwd, name, acc, model.id])
          return this.failStart ? Promise.reject(new Error('boom')) : Promise.resolve(this.newTag)
        },
        resume: (cwd, sid, acc, name, model) => {
          if (model !== undefined) this.calls.push(['resume', cwd, sid, acc, name, model.id])
          else this.calls.push(name === undefined ? ['resume', cwd, sid, acc] : ['resume', cwd, sid, acc, name])
          return this.failResume ? Promise.reject(new Error('resume failed')) : Promise.resolve()
        },
        isHosted: (tag, pid) => {
          this.calls.push(['isHosted', tag, pid])
          return Promise.resolve(this.hosted)
        },
        stopIfDetached: (tag) => {
          this.calls.push(['stopIfDetached', tag])
          return Promise.resolve(tag === 'tag-1')
        },
        isDetached: (tag) => {
          this.calls.push(['isDetached', tag])
          return Promise.resolve(tag === 'tag-1')
        },
        close: (tag, pane) => {
          this.calls.push(['close', tag, pane])
          this.onClose?.()
          return Promise.resolve(this.closeOk ?? tag === 'tag-1')
        },
        stop: (tag) => {
          this.calls.push(['stop', tag])
          return this.failStop ? Promise.reject(new Error('tmux kill-session failed')) : Promise.resolve()
        },
      },
      logins: {
        startLogin: (events) => {
          this.calls.push(['startLogin'])
          if (this.flowId !== undefined) return false
          this.loginEvents = events
          this.flowId = 'abcd1234'
          return true
        },
        submitCode: (code) => {
          this.calls.push(['submitCode', code])
          return Promise.resolve()
        },
        cancelLogin: (key) => {
          this.calls.push(['cancelLogin', key])
          const ok = key === this.flowId
          if (ok) this.flowId = undefined
          return Promise.resolve(ok)
        },
        get flowId() {
          return currentFlow()
        },
        get loginUrl() {
          return waitingUrl()
        },
        remove: (id) => {
          this.calls.push(['remove', id])
          return Promise.resolve(this.removeResult)
        },
      },
      drainMirror: (tag) => {
        this.calls.push(['drain', tag])
        const out = this.drained
        this.drained = []
        return out
      },
      clock,
      newId: () => `id-${String(++ids)}`,
      ...over,
    }
  }
}

export interface CoreSetup {
  core: AgentCore
  clock: ManualClock
  fakes: Fakes
  pair: ReturnType<typeof memoryTransportPair>
  received: AgentToHub[]
  hub: HubSide
}

export function setup(over: Partial<AgentCoreDeps> = {}, configure?: (fakes: Fakes) => void): CoreSetup {
  const fakes = new Fakes()
  configure?.(fakes)
  const clock = new ManualClock()
  const core = new AgentCore(fakes.deps(clock, over))
  const pair = memoryTransportPair()
  const received: AgentToHub[] = []
  pair.hub.onMessage((m) => received.push(m))
  core.attach(pair.agent)
  return { core, clock, fakes, pair, received, hub: pair.hub }
}

let requests = 0

export function resultFor(received: AgentToHub[], requestId: string): ResultMessage | undefined {
  for (const m of received) if (m.type === 'result' && m.requestId === requestId) return m
  return undefined
}

export async function waitResult(received: AgentToHub[], requestId: string): Promise<ResultMessage> {
  for (let i = 0; i < 3000; i++) {
    const r = resultFor(received, requestId)
    if (r) return r
    await tick()
  }
  throw new Error(`no result for ${requestId}`)
}

export function sendCommand(hub: HubSide, name: string, args: unknown): string {
  requests += 1
  const requestId = `r${String(requests)}`
  hub.send({ type: 'command', requestId, name, args } as Parameters<HubSide['send']>[0])
  return requestId
}

export async function command(s: Pick<CoreSetup, 'hub' | 'received'>, name: string, args: unknown): Promise<ResultMessage> {
  return waitResult(s.received, sendCommand(s.hub, name, args))
}

export interface Done {
  ok: true
  data?: unknown
}

export function done(r: ResultMessage): Done {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`)
  return r
}

export function dataOf(r: ResultMessage): unknown {
  return done(r).data
}

export function errorOf(r: ResultMessage): AgentError {
  if (r.ok) throw new Error('expected an error result')
  return r.error
}

export function ofType<T extends AgentToHub['type']>(received: AgentToHub[], type: T): Extract<AgentToHub, { type: T }>[] {
  return received.filter((m): m is Extract<AgentToHub, { type: T }> => m.type === type)
}

export function first<T extends AgentToHub['type']>(received: AgentToHub[], type: T): Extract<AgentToHub, { type: T }> {
  const found = ofType(received, type)[0]
  if (!found) throw new Error(`no ${type} message`)
  return found
}
