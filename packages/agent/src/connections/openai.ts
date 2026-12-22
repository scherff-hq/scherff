import { readOpenAiModels, type ConnectionModel } from '@scherff/protocol'
import { AgentFailure } from '../util/failure'
import { getJson, type ListerDeps } from './fetch-json'

export async function listOpenAiModels(token: string, deps: ListerDeps, manualContext?: number): Promise<ConnectionModel[]> {
  const body = await getJson(`${deps.baseUrl}/v1/models`, { Authorization: `Bearer ${token}` }, deps)
  const models = readOpenAiModels(body, manualContext)
  if (models.length === 0) throw new AgentFailure('connection_no_models')
  return models
}
