import { CONNECTION_MODELS_MAX, connectionModelSchema, type ConnectionModel } from '@scherff/protocol'
import { AgentFailure } from '../util/failure'
import { getJson, positiveInt, recordOf, type ListerDeps } from './fetch-json'

const EXCLUDED = /tts|image|audio|embedding|live|robotics|computer-use/

export async function listGeminiModels(token: string, deps: ListerDeps): Promise<ConnectionModel[]> {
  const body = recordOf(await getJson(`${deps.baseUrl}/v1beta/models?pageSize=1000`, { 'x-goog-api-key': token }, deps))
  const models: ConnectionModel[] = []
  for (const row of Array.isArray(body.models) ? body.models : []) {
    const { name, displayName, inputTokenLimit, outputTokenLimit, supportedGenerationMethods } = recordOf(row)
    if (typeof name !== 'string' || !Array.isArray(supportedGenerationMethods) || !supportedGenerationMethods.includes('generateContent')) continue
    const id = name.replace(/^models\//, '')
    if (!id.startsWith('gemini-') || EXCLUDED.test(id)) continue
    const context = positiveInt(inputTokenLimit)
    const output = positiveInt(outputTokenLimit)
    const parsed = connectionModelSchema.safeParse({
      id,
      label: typeof displayName === 'string' ? displayName : id,
      ...(context === undefined ? {} : { context }),
      ...(output === undefined ? {} : { output }),
    })
    if (parsed.success && models.length < CONNECTION_MODELS_MAX) models.push(parsed.data)
  }
  if (models.length === 0) throw new AgentFailure('connection_no_models')
  return models
}
