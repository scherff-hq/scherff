import { CONNECTION_MODELS_MAX, readGeminiModels, type ConnectionModel } from '@scherff/protocol'
import { AgentFailure } from '../util/failure'
import { getJson, type ListerDeps } from './fetch-json'

export async function listGeminiModels(token: string, deps: ListerDeps): Promise<ConnectionModel[]> {
  const body = await getJson(`${deps.baseUrl}/v1beta/models?pageSize=1000`, { 'x-goog-api-key': token }, deps)
  const models = readGeminiModels(body).slice(0, CONNECTION_MODELS_MAX)
  if (models.length === 0) throw new AgentFailure('connection_no_models')
  return models
}
