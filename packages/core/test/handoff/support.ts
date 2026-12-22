import { AgentCommandError } from '@scherff/protocol'
import type { Account, CommandHandlers, HandoffReceipt, HandoffState, SessionInfo } from '@scherff/protocol'
import type { Action, IntentResult, Message, Ulid } from '@scherff/sdk'
import { ACCOUNTS, controlRig, live } from '../control/support'
import type { ControlRig } from '../control/support'
import type { Clock } from '../../src/index'
import { until } from '../support/helpers'
import { SID_A } from '../support/sessions'
import type { StoreEnv } from '../support/stores'

export const SID = SID_A
export const REMOTE = 'git@github.com:o/r.git'
export const HEAD = 'a'.repeat(40)
export const WIP_SHA = 'b'.repeat(40)
export const WIP_REF = `scherff/wip/${SID.slice(0, 8)}`

export const userLine = (text: string): string => JSON.stringify({ type: 'user', cwd: '/m/r', sessionId: SID, message: { role: 'user', content: text } })
export const assistantLine = (text: string): string =>
  JSON.stringify({ type: 'assistant', cwd: '/m/r', sessionId: SID, message: { role: 'assistant', content: [{ type: 'text', text }] } })

export const modelLine = (model: string, extra: object = {}): string =>
  JSON.stringify({ type: 'assistant', cwd: '/m/r', sessionId: SID, message: { role: 'assistant', model, content: [] }, ...extra })

export type RepoState = Extract<HandoffState, { repo: true }>

export const cleanState: RepoState = {
  repo: true,
  clean: true,
  changes: 0,
  untracked: [],
  untrackedCount: 0,
  branch: 'main',
  head: HEAD,
  remoteUrl: REMOTE,
  pushed: true,
}

export const dirtyState: RepoState = { ...cleanState, clean: false, changes: 2, untracked: ['new.ts'], untrackedCount: 1 }

const receipt: HandoffReceipt = { dropped: 1, git: { branch: 'main', sha: HEAD, detached: false } }

type ReceiveKind = 'check' | 'transfer' | 'resume'

interface ReceiveCall {
  kind: ReceiveKind
  args: Record<string, unknown>
}

export interface WorldOptions {
  state?: HandoffState
  copy?: string[] | null
  flushOffset?: number
  session?: Partial<SessionInfo>
  noBranch?: boolean
  clock?: Clock
  srvAccounts?: Account[]
  srvFavorites?: { label: string; path: string; repo?: string }[]
  macHandlers?: CommandHandlers
  receive?: (kind: ReceiveKind, args: Record<string, unknown>) => HandoffReceipt | undefined | Promise<HandoffReceipt | undefined>
  receipt?: HandoffReceipt
}

export interface World {
  r: ControlRig
  order: string[]
  received: ReceiveCall[]
  state: { value: HandoffState }
  conversation: Ulid
  act(mode?: string, over?: Record<string, unknown>): Promise<IntentResult>
  press(code: string, nth?: number): Promise<IntentResult>
  messages(): Promise<Message[]>
  codes(): Promise<string[]>
  notices(): Promise<{ code: string; params?: Record<string, string | number> }[]>
  buttons(): Promise<Message['actions']>
  macCommands(): string[]
  dropMac(notified?: boolean): Promise<void>
  kinds(kind: ReceiveKind): Record<string, unknown>[]
}

const jl = (lines: string[]): string => lines.map((l) => `${l}\n`).join('')

export async function world(env: StoreEnv, options: WorldOptions = {}): Promise<World> {
  const r = await controlRig(env, options.clock === undefined ? {} : { clock: options.clock })
  const order: string[] = []
  const received: ReceiveCall[] = []
  const state = { value: options.state ?? cleanState }
  const copy = options.copy === undefined ? [userLine('hello'), assistantLine('done')] : options.copy
  const bytes = copy === null ? 0 : Buffer.byteLength(jl(copy))
  const accounts = ACCOUNTS.slice(0, 1)
  await r.up('mac', {
    sessions: [live('t1', { sessionId: SID, cwd: '/m/r', ...(options.noBranch === true ? {} : { branch: 'main' }), ...options.session })],
    accounts,
    favorites: [{ label: 'r', path: '/m/r', repo: REMOTE }],
    handlers: {
      transcriptResend: () => {
        order.push('mac:flush')
        return { offset: options.flushOffset ?? bytes }
      },
      handoffPrepare: (a) => {
        order.push(a.wip === true ? 'mac:wip' : 'mac:prepare')
        const current = state.value
        return a.wip === true && current.repo ? { ...current, wipSha: WIP_SHA, wipRef: WIP_REF } : current
      },
      isHosted: () => {
        order.push('mac:isHosted')
        return { hosted: true }
      },
      stop: () => {
        order.push('mac:stop')
        r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('t1', { sessionId: SID, connected: false, status: 'ended' }) } })
        return undefined
      },
      ...options.macHandlers,
    },
  })
  await r.up('srv', {
    accounts: options.srvAccounts ?? accounts,
    favorites: options.srvFavorites ?? [{ label: 'r', path: '/s/r', repo: REMOTE }],
    handlers: {
      handoffReceive: async (a) => {
        const kind: ReceiveKind = a.check === true ? 'check' : a.lines === undefined ? 'resume' : 'transfer'
        order.push(`srv:${kind}`)
        const args = a as unknown as Record<string, unknown>
        received.push({ kind, args })
        const custom = await options.receive?.(kind, args)
        if (custom !== undefined) return custom
        return kind === 'resume' ? (options.receipt ?? receipt) : {}
      },
    },
  })
  if (copy !== null) r.transcripts.store.append('mac', SID, 0, copy)
  const conversation = r.conversation('t1@mac')
  const messages = (): Promise<Message[]> => r.store.messages.page(conversation, { limit: 200 })
  const notices = async () =>
    (await messages())
      .flatMap((m) => m.blocks)
      .flatMap((b) =>
        b.type === 'notice' && b.code !== 'machine_offline' ? [b.params === undefined ? { code: b.code } : { code: b.code, params: b.params }] : [],
      )
  return {
    r,
    order,
    received,
    state,
    conversation,
    messages,
    notices,
    codes: async () => (await notices()).map((n) => n.code),
    buttons: async () => (await messages()).findLast((m) => m.actions.length > 0)?.actions ?? [],
    macCommands: () => r.commands('mac').map((c) => c.name),
    async dropMac(notified = true) {
      await r.down('mac')
      if (!notified) return
      await until(async () => (await messages()).some((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'machine_offline')))
    },
    kinds: (kind) => received.filter((c) => c.kind === kind).map((c) => c.args),
    act: (mode, over = {}) =>
      r.act({ type: 'session.handoff', conversationId: conversation, target: 'srv', ...(mode === undefined ? {} : { mode }), ...over } as Action),
    async press(code, nth = 0) {
      const button = (await messages()).findLast((m) => m.actions.length > 0)?.actions.flat()[nth]
      if (button === undefined || !('code' in button.label) || button.label.code !== code) throw new Error(`no ${code} button`)
      return r.act(button.action)
    },
  }
}

export const failing = (code: string, params?: Record<string, string | number>): never => {
  throw new AgentCommandError({ code, ...(params === undefined ? {} : { params }) } as ConstructorParameters<typeof AgentCommandError>[0])
}
