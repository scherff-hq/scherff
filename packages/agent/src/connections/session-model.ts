import { chooseConnectionModel, type AccountApi } from '@scherff/protocol'
import { isTranslatedConnection, type ModelChoice } from '../accounts/accounts'
import type { AgentCoreDeps } from '../core/deps'
import { readLastModel } from '../transcript/context'
import { AgentFailure } from '../util/failure'

export function sessionModel(api: AccountApi | undefined, wanted: string | undefined): ModelChoice | undefined {
  const choice = chooseConnectionModel(api, wanted)
  if (choice === undefined) return undefined
  if ('refusal' in choice) throw new AgentFailure(choice.refusal)
  const { id, context, output } = choice.model
  return { id, ...(context === undefined ? {} : { context }), ...(output === undefined ? {} : { output }) }
}

export async function accountModel(
  deps: Pick<AgentCoreDeps, 'accounts' | 'connections'>,
  accountId: string | undefined,
  wanted: () => string | undefined,
): Promise<ModelChoice | undefined> {
  const account = deps.accounts().find((a) => a.id === accountId)
  if (account === undefined || !isTranslatedConnection(account)) return undefined
  let api = deps.connections?.apiOf(account.id)
  if (api?.models.length === 0) {
    await deps.connections?.refreshModels?.()
    api = deps.connections?.apiOf(account.id)
  }
  return sessionModel(api, wanted())
}

export function transcriptModel(deps: Pick<AgentCoreDeps, 'transcriptPath'>, sessionId: string | undefined, cwd: string, known?: string): string | undefined {
  const path = known ?? (sessionId === undefined ? undefined : deps.transcriptPath?.(sessionId, cwd))
  return path === undefined ? undefined : readLastModel(path)
}
