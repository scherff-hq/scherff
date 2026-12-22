import { chooseConnectionModel, isObject, modelIdSchema, parseObject } from '@scherff/protocol'
import type { ProviderAccount } from '@scherff/protocol'
import { refuse } from '../input/common'
import type { Refusal } from '../input/common'
import type { HandoffTranscripts } from './handoff-steps'

function lastModel(lines: readonly string[]): string | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const obj = parseObject(lines[i] ?? '')
    if (!obj || obj.isSidechain === true || obj.type !== 'assistant' || !isObject(obj.message)) continue
    const model = modelIdSchema.safeParse(obj.message.model)
    if (model.success) return model.data
  }
  return undefined
}

export async function connectionRefusal(
  transcripts: Pick<HandoffTranscripts, 'store'>,
  account: ProviderAccount | undefined,
  machineId: string,
  sessionId: string,
): Promise<Refusal | undefined> {
  if (chooseConnectionModel(account?.api, undefined) === undefined) return undefined
  const copy = await transcripts.store.readAsync(machineId, sessionId)
  const choice = chooseConnectionModel(account?.api, lastModel(copy?.split('\n') ?? []))
  return choice !== undefined && 'refusal' in choice ? refuse(choice.refusal) : undefined
}
