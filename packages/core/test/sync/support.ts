import { AgentCommandError, RpcError } from '@scherff/protocol'
import type { CommandHandlers, SessionInfo } from '@scherff/protocol'
import { HubSync } from '../../src/index'
import type { HubSyncDeps, Links, RepoActivity, Store } from '../../src/index'
import { manualClock } from '../input/support'
import type { ManualClock } from '../input/support'
import { until } from '../support/helpers'
import type { StoreEnv } from '../support/stores'
import { controlRig, live } from '../control/support'
import type { ControlRig, ControlRigOptions } from '../control/support'

export const REMOTE = 'git@github.com:o/r.git'
export const SHA_A = 'a'.repeat(40)
export const SNAPSHOT = 'abcdef1234000000000000000000000000000000'
export const WIP = 'scherff/wip/mac/main'

export interface LocalWorkReply {
  dirty: number
  unpushed: boolean
  untracked: number
  branch?: string
  head?: string
  tree?: string
}

export function work(extra: Partial<LocalWorkReply> = {}): LocalWorkReply {
  return {
    dirty: 0,
    unpushed: false,
    untracked: 0,
    branch: 'main',
    head: 'ddc57447cc37b3fec49dde074e669137a8dc86e1',
    tree: 'f503ccbc3d52af6e56a47a212e2cde219f9f9d70',
    ...extra,
  }
}

export const applied = (git: { branch?: string; sha: string; detached: boolean }, backup?: string) => (backup === undefined ? { git } : { git, backup })

interface Sent {
  machine: string
  name: string
  args: Record<string, unknown>
}

export interface CountingClock extends ManualClock {
  active(): number
}

function countingClock(): CountingClock {
  const clock = manualClock()
  const open = new Set<unknown>()
  return {
    now: () => clock.now(),
    advance: (ms) => {
      clock.advance(ms)
    },
    setTimeout(fn, ms) {
      const handle = clock.setTimeout(() => {
        open.delete(handle)
        fn()
      }, ms)
      open.add(handle)
      return handle
    },
    clearTimeout(handle) {
      open.delete(handle)
      clock.clearTimeout(handle)
    },
    active: () => open.size,
  }
}

export interface UnitOptions {
  activity?: RepoActivity[]
  online?: string[]
  timeoutMs?: number | undefined
  busy?: string[]
  store?: Store
}

export async function unitSync(env: StoreEnv, options: UnitOptions = {}) {
  const store = options.store ?? (await env.open())
  const clock = countingClock()
  const sent: Sent[] = []
  let activity = options.activity ?? []
  const online = new Set(options.online ?? ['mac', 'srv'])
  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {}
  const names: Record<string, string> = { mac: 'MacBook', srv: 'Server' }
  const command = (machine: string, name: string, args: unknown) => {
    sent.push({ machine, name, args: args as Record<string, unknown> })
    const handler = handlers[`${machine}:${name}`]
    if (handler === undefined) return Promise.reject(new Error(`no handler ${machine}:${name}`))
    return Promise.resolve()
      .then(() => handler(args as Record<string, unknown>))
      .catch((e: unknown) => {
        if (e instanceof AgentCommandError) throw new RpcError('remote', e.error.code, e.error)
        throw e
      })
  }
  const deps: HubSyncDeps = {
    activity: (): RepoActivity[] => activity,
    command: command as Links['command'],
    online: (machineId) => online.has(machineId),
    busy: (machineId, path) => (options.busy ?? []).includes(`${machineId}:${path}`),
    machineName: (machineId) => Promise.resolve(names[machineId] ?? machineId),
    settings: store.settings,
    clock,
    timeoutMs: 'timeoutMs' in options ? options.timeoutMs : 20_000,
  }
  return {
    sync: new HubSync(deps),
    sent,
    store,
    clock,
    handlers,
    setActivity: (next: RepoActivity[]) => {
      activity = next
    },
  }
}

export const at = (machineId: string, cwd: string, time: number): RepoActivity => ({ machineId, cwd, at: time })

export interface Flow {
  r: ControlRig
  events: string[]
}

export async function flowRig(env: StoreEnv, options: ControlRigOptions & { timeout?: number | null } = {}): Promise<Flow> {
  const { timeout = 20, ...rest } = options
  const r = await controlRig(env, { ...rest, config: timeout === null ? {} : { syncTimeoutSeconds: timeout } })
  return { r, events: [] }
}

export function srvHandlers(flow: Flow, over: CommandHandlers = {}): CommandHandlers {
  return {
    localWork: () => work(),
    syncApply: () => applied({ sha: SNAPSHOT, detached: true }),
    launch: () => {
      flow.events.push('start')
      return { tag: 'new-tag' }
    },
    resume: () => {
      flow.events.push('resume')
      return undefined
    },
    ...over,
  }
}

export const macSession = (over: Partial<SessionInfo> = {}): SessionInfo => live('t1', { cwd: '/m/r', remote: REMOTE, activeAt: 90, ...over })

export const snapshotReply = (dirty = 1) => ({ work: work({ dirty }), snapshot: { sha: SNAPSHOT, ref: WIP } })

export async function upKnown(r: ControlRig, machineId: string, over: Parameters<ControlRig['up']>[1] = {}): Promise<void> {
  await r.up(machineId, over)
  for (const session of over.sessions ?? []) if (session.remote !== undefined) await known(r, machineId, session.cwd)
}

async function known(r: ControlRig, machineId: string, cwd: string): Promise<void> {
  await until(() => r.directory.remoteAt(machineId, cwd) !== undefined)
}

export async function bothUp(flow: Flow, srv: CommandHandlers = {}, mac: CommandHandlers = {}, macSessions: SessionInfo[] = [macSession()]): Promise<void> {
  const { r } = flow
  await r.up('mac', {
    sessions: macSessions,
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: { syncPrepare: () => snapshotReply(), ...mac },
  })
  await r.up('srv', { favorites: [{ label: 'r', path: '/s/r', repo: REMOTE }], handlers: srvHandlers(flow, srv) })
  for (const session of macSessions) await known(r, 'mac', session.cwd)
}
