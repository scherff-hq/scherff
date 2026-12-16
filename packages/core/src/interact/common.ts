import type { CommandArgs, CommandName, CommandResult } from '@scherff/protocol'
import type { ActionButton, Block, IntentResult, NoticeCode } from '@scherff/sdk'
import type { Records } from '../bus/records'
import { refuse } from '../input/common'
import type { SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'

export interface InteractDeps {
  store: Store
  records: Records
  directory: SessionDirectory
  clock: Clock
  serial: (key: string, fn: () => Promise<void>) => Promise<void>
  isOnline: (machineId: string) => boolean
  command: <N extends CommandName>(machineId: string, name: N, args: CommandArgs<N>) => Promise<CommandResult<N>>
  log: (scope: string) => (e: unknown) => void
}

export async function inSerial(deps: InteractDeps, key: string, fn: () => Promise<IntentResult>): Promise<IntentResult> {
  let result: IntentResult = refuse('internal')
  await deps.serial(key, async () => {
    result = await fn()
  })
  return result
}

export async function isLoud(deps: InteractDeps): Promise<boolean> {
  return (await deps.store.settings.mode()) === 'away'
}

export async function sessionMessage(deps: InteractDeps, conversationId: string, blocks: Block[], actions: ActionButton[][], notify: boolean): Promise<string> {
  const message = await deps.records.createMessage({ conversationId, author: { kind: 'session' }, blocks, actions, notify })
  return message.id
}

export async function noticeIn(deps: InteractDeps, conversationId: string, code: NoticeCode, actions: ActionButton[][] = [], notify = false): Promise<void> {
  await deps.records.createMessage({ conversationId, author: { kind: 'system' }, blocks: [{ type: 'notice', code }], actions, notify })
}
