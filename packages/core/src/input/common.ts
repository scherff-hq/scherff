import { RpcError } from '@scherff/protocol'
import type { CommandArgs, CommandName, CommandResult } from '@scherff/protocol'
import type { Action, ActionButton, Block, IntentResult, Message, NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import type { Records } from '../bus/records'
import type { QueueConfig } from '../config/hub-config'
import type { HubSession, SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'

export interface InputDeps {
  store: Store
  records: Records
  directory: SessionDirectory
  clock: Clock
  queue: QueueConfig
  serial: (key: string, fn: () => Promise<void>) => Promise<void>
  isOnline: (machineId: string) => boolean
  machineName: (machineId: string) => Promise<string>
  command: <N extends CommandName>(machineId: string, name: N, args: CommandArgs<N>) => Promise<CommandResult<N>>
  log: (scope: string) => (e: unknown) => void
}

export type Verdict = 'ok' | 'busy' | 'awaiting' | 'ended'

export type Refusal = Extract<IntentResult, { ok: false }>

export const OK: IntentResult = { ok: true }

export function refuse(code: NoticeCode, params?: NoticeParams): Refusal {
  return params === undefined ? { ok: false, code } : { ok: false, code, params }
}

export type ActionHandler<T extends Action['type']> = (action: Extract<Action, { type: T }>) => Promise<IntentResult>

export type ActionHandlers = { [T in Action['type']]?: ActionHandler<T> }

export function inputVerdict(s: HubSession | undefined): Verdict {
  if (s?.connected !== true) return 'ended'
  switch (s.status) {
    case 'idle':
      return 'ok'
    case 'busy':
      return 'busy'
    case 'awaiting_permission':
    case 'awaiting_answer':
      return 'awaiting'
    case 'ended':
      return 'ended'
  }
}

export function liveSession(directory: SessionDirectory, conversationId: Ulid): HubSession | undefined {
  const s = directory.byConversation(conversationId)
  return s?.connected === true && s.status !== 'ended' ? s : undefined
}

export function failureOf(e: unknown, log: (e: unknown) => void): Refusal {
  if (e instanceof RpcError && e.kind === 'remote' && e.error !== undefined) return refuse(e.error.code, e.error.params)
  if (e instanceof Error && e.message.endsWith('offline')) return refuse('offline')
  log(e)
  return refuse('not_ready')
}

export async function say(deps: InputDeps, conversationId: Ulid, blocks: Block[], actions?: ActionButton[][]): Promise<Message> {
  return deps.records.createMessage({
    conversationId,
    author: { kind: 'system' },
    blocks,
    ...(actions === undefined ? {} : { actions }),
    notify: false,
  })
}

export async function sendInbound(deps: InputDeps, s: HubSession, text: string): Promise<Refusal | undefined> {
  try {
    await deps.command(s.machineId, 'inbound', { tag: s.tag, text })
  } catch (e) {
    return failureOf(e, deps.log('input'))
  }
  deps.directory.markBusy(s.key)
  return undefined
}

export async function markDelivered(deps: InputDeps, messageIds: (Ulid | undefined)[]): Promise<void> {
  for (const id of messageIds) {
    if (id === undefined) continue
    try {
      await deps.records.updateMessage(id, { delivery: 'delivered' })
    } catch (e) {
      deps.log('input')(e)
    }
  }
}

export async function resumeOffer(deps: InputDeps, conversationId: Ulid, rows?: ActionButton[][]): Promise<void> {
  const row = [deps.records.button({ type: 'session.resume', conversationId }, { code: 'button_resume' })]
  await say(deps, conversationId, [{ type: 'notice', code: 'session_ended' }], rows ?? [row])
}

export async function inSerial(deps: InputDeps, key: string, fn: () => Promise<IntentResult>): Promise<IntentResult> {
  let result: IntentResult = refuse('internal')
  await deps.serial(key, async () => {
    result = await fn()
  })
  return result
}
