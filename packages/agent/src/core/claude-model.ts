import type { CommandArgs } from '@scherff/protocol'
import type { ModelChoice } from '../accounts/accounts'
import { claudeModel, modelNameOf } from '../claude/models'
import { AgentFailure } from '../util/failure'
import type { CoreContext } from './context'
import type { AgentCoreDeps } from './deps'

export function launchModel(id: string | undefined): ModelChoice | undefined {
  return id === undefined ? undefined : (claudeModel(id) ?? { id })
}

export function keptModel(deps: Pick<AgentCoreDeps, 'claudeModels'>, sessionId: string | undefined): ModelChoice | undefined {
  return launchModel(sessionId === undefined ? undefined : deps.claudeModels?.of(sessionId))
}

export async function setClaudeModel(ctx: CoreContext, { tag, model }: CommandArgs<'setModel'>): Promise<undefined> {
  const { deps } = ctx
  const session = deps.sessions().find((s) => s.tag === tag && s.connected)
  if (session?.pane === undefined || deps.modelMenu === undefined) throw new AgentFailure('session_not_connected', { tag })
  if (session.status !== 'idle') throw new AgentFailure('session_not_connected', { tag }, 'a turn is running')
  const wanted = claudeModel(model)
  if (wanted === undefined) throw new AgentFailure('model_unavailable', { model })
  const result = await deps.modelMenu.pick(session.pane, wanted)
  if (result === 'refused') throw new AgentFailure('model_unavailable', { model: modelNameOf(wanted.id) })
  if (result === 'stuck') throw new AgentFailure('model_not_changed')
  deps.claudeModels?.pick(tag, model)
  return undefined
}
