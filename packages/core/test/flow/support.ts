import type { CommandHandlers, HookEvent, MirrorEvent, PermissionRequest, Recap, SessionInfo } from '@scherff/protocol'
import type { Block, Message } from '@scherff/sdk'
import type { Clock } from '../../src/index'
import { createLinks, createPresence, createSessionFlow } from '../../src/index'
import type { FlowExtension, HubSession, SessionFlow } from '../../src/index'
import { noop } from '../support/helpers'
import { agentFor } from '../support/links'
import type { Agent } from '../support/links'
import { sessionRig, snap } from '../support/sessions'
import type { SessionRig } from '../support/sessions'
import type { StoreEnv } from '../support/stores'

export interface FlowRig extends SessionRig {
  flow: SessionFlow
  links: ReturnType<typeof createLinks>
  agents: Record<string, Agent>
  connect(machineId: string, sessions: SessionInfo[], over?: Parameters<typeof agentFor>[1], handlers?: CommandHandlers): Agent
  session(key: string): HubSession
  messages(key: string): Promise<Message[]>
  blocks(key: string): Promise<Block[][]>
  hook(machineId: string, tag: string, name: string, extra?: Partial<HookEvent>, session?: SessionInfo, recap?: Recap): Promise<Record<string, unknown>>
  mirror(machineId: string, tag: string, events: MirrorEvent[]): Promise<void>
}

const MACHINES = [
  { id: 'mac', name: 'MacBook' },
  { id: 'srv', name: 'Server' },
]

export interface Grace {
  clock: Clock
  graceMs: number
}

export async function flowRig(env: StoreEnv, machines = MACHINES, grace?: Grace): Promise<FlowRig> {
  const r = await sessionRig(env, machines)
  const links = createLinks({ log: () => (e) => r.logged.push(e) })
  r.useProviders(links)
  const agents: Record<string, Agent> = {}
  const flow = createSessionFlow({
    store: r.store,
    records: r.records,
    directory: r.directory,
    machines: () => Promise.resolve(machines),
    accounts: (m, p) => links.accounts(m, p),
    favorites: (m) => links.favorites(m),
    isOnline: (m) => links.isOnline(m),
    log: () => (e) => r.logged.push(e),
    hookReply: (m, id, response) => links.hookReply(m, id, response),
  })
  const presence = createPresence({
    directory: r.directory,
    store: r.store,
    records: r.records,
    machines: () => Promise.resolve(machines),
    isOnline: (m) => links.isOnline(m),
    sink: flow,
    clock: grace?.clock ?? { ...env.clock, setTimeout: (fn) => (fn(), 0) },
    graceMs: grace?.graceMs ?? 0,
    log: () => noop,
  })
  presence.attach(links)
  flow.attach(links)
  flow.extend({ onStale: (s) => presence.noticeStale(s) })
  const session = (key: string): HubSession => {
    const s = r.directory.get(key)
    if (s === undefined) throw new Error(`no session ${key}`)
    return s
  }
  const messages = async (key: string): Promise<Message[]> => {
    const id = session(key).conversationId
    return id === undefined ? [] : r.store.messages.page(id, { limit: 200 })
  }
  return {
    ...r,
    flow,
    links,
    agents,
    session,
    messages,
    blocks: async (key) => (await messages(key)).map((m) => m.blocks),
    connect(machineId, sessions, over = {}, handlers) {
      const agent = agentFor(machineId, { sessions, ...over }, handlers)
      links.connect(agent.conn)
      agents[machineId] = agent
      return agent
    },
    hook: (machineId, tag, name, extra = {}, snapshot, recap) =>
      flow.onHook(machineId, {
        kind: 'hook',
        hook: { tag, hook_event_name: name, session_id: `sess-${tag}`, cwd: '/w/demo', ...extra },
        ...(snapshot === undefined ? {} : { session: snapshot }),
        ...(recap === undefined ? {} : { recap }),
      }),
    mirror: (machineId, tag, events) => flow.onMirror(machineId, tag, events),
  }
}

export const request: PermissionRequest = { type: 'permission_request', request_id: 'r1', tool_name: 'Bash', description: 'run', input_preview: 'ls' }

export function extension(log: string[], over: Partial<FlowExtension> = {}): FlowExtension {
  return {
    afterDone: (s) => {
      log.push(`afterDone ${s.key}`)
      return Promise.resolve()
    },
    onTooLong: (s) => {
      log.push(`tooLong ${s.key}`)
      return Promise.resolve()
    },
    onMachineOffline: (s) => {
      log.push(`offline ${s.key}`)
      return Promise.resolve()
    },
    onEnded: (s) => {
      log.push(`ended ${s.key}`)
      return Promise.resolve()
    },
    ...over,
  }
}

export { snap }
