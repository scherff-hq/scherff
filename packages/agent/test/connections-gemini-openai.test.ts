import { describe, expect, test } from 'bun:test'
import { listGeminiModels } from '../src/connections/gemini'
import { listOpenAiModels } from '../src/connections/openai'
import { AgentFailure } from '../src/util/failure'

const TOKEN = 'machine-token-0000'
const HUB = 'https://hub.example/agent/model/aaaa0001'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function fetcher(answer: Response | (() => Response)) {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetchFn = ((url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string> })
    return Promise.resolve(typeof answer === 'function' ? answer() : answer.clone())
  }) as unknown as typeof fetch
  return { calls, deps: { fetch: fetchFn, baseUrl: HUB } }
}

const gemini = (name: string, extra: Record<string, unknown> = {}) => ({
  name: `models/${name}`,
  displayName: name.toUpperCase(),
  inputTokenLimit: 1_048_576,
  outputTokenLimit: 65_536,
  supportedGenerationMethods: ['generateContent', 'countTokens'],
  ...extra,
})

async function failure(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (e) {
    return e instanceof AgentFailure ? e.code : String(e)
  }
  return ''
}

describe('gemini model list', () => {
  test('asks the hub with the machine key and keeps only chat models with their limits', async () => {
    const f = fetcher(
      json({
        models: [
          gemini('gemini-2.5-pro'),
          gemini('gemini-2.5-flash-preview-tts'),
          gemini('gemini-2.5-flash-image'),
          gemini('gemini-live-2.5-flash'),
          gemini('gemini-embedding-001'),
          gemini('gemini-robotics-er-1.5'),
          gemini('gemini-2.5-computer-use-preview'),
          gemini('gemini-native-audio'),
          gemini('gemini-2.5-flash', { supportedGenerationMethods: ['embedContent'] }),
          gemini('gemma-3-27b-it'),
          { name: 'models/gemini-nolimits', displayName: 'No Limits', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
    )
    const models = await listGeminiModels(TOKEN, f.deps)
    expect(f.calls).toEqual([{ url: `${HUB}/v1beta/models?pageSize=1000`, headers: { 'x-goog-api-key': TOKEN } }])
    expect(models).toEqual([
      { id: 'gemini-2.5-pro', label: 'GEMINI-2.5-PRO', context: 1_048_576, output: 65_536 },
      { id: 'gemini-nolimits', label: 'No Limits' },
    ])
  })

  test('a key Google refuses with a 400 key-invalid answer is a rejected key, any other 400 stays unreachable', async () => {
    const invalid = { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } }
    expect(await failure(listGeminiModels(TOKEN, fetcher(json(invalid, 400)).deps))).toBe('connection_key_rejected')
    expect(await failure(listGeminiModels(TOKEN, fetcher(json({ error: { status: 'INVALID_ARGUMENT', message: 'bad page size' } }, 400)).deps))).toBe(
      'connection_unreachable',
    )
    expect(await failure(listGeminiModels(TOKEN, fetcher(new Response('not json', { status: 400 })).deps))).toBe('connection_unreachable')
  })

  test('a rejected key, an unreachable hub and an empty list have their own codes', async () => {
    expect(await failure(listGeminiModels(TOKEN, fetcher(json({}, 401)).deps))).toBe('connection_key_rejected')
    expect(await failure(listGeminiModels(TOKEN, fetcher(json({}, 500)).deps))).toBe('connection_unreachable')
    expect(await failure(listGeminiModels(TOKEN, fetcher(json({ models: [gemini('gemini-x-tts')] })).deps))).toBe('connection_no_models')
    const down = { fetch: (() => Promise.reject(new Error(`boom ${TOKEN}`))) as unknown as typeof fetch, baseUrl: HUB }
    expect(await failure(listGeminiModels(TOKEN, down))).toBe('connection_unreachable')
  })
})

describe('openai model list', () => {
  test('sends a bearer key and reads the context from the first field the server gives', async () => {
    const f = fetcher(
      json({
        data: [
          { id: 'a', context_length: 1000, max_model_len: 2000 },
          { id: 'b', max_model_len: 2000, meta: { n_ctx: 3000 } },
          { id: 'c', meta: { n_ctx: 3000 } },
          { id: 'd' },
        ],
      }),
    )
    const models = await listOpenAiModels(TOKEN, f.deps, 4096)
    expect(f.calls).toEqual([{ url: `${HUB}/v1/models`, headers: { Authorization: `Bearer ${TOKEN}` } }])
    expect(models).toEqual([
      { id: 'a', label: 'a', context: 1000 },
      { id: 'b', label: 'b', context: 2000 },
      { id: 'c', label: 'c', context: 3000 },
      { id: 'd', label: 'd', context: 4096 },
    ])
  })

  test('without a manual value a model with no context stays without one', async () => {
    expect(await listOpenAiModels(TOKEN, fetcher(json({ data: [{ id: 'd' }] })).deps)).toEqual([{ id: 'd', label: 'd' }])
  })

  test('failures carry the same codes', async () => {
    expect(await failure(listOpenAiModels(TOKEN, fetcher(json({}, 403)).deps))).toBe('connection_key_rejected')
    expect(await failure(listOpenAiModels(TOKEN, fetcher(json({}, 502)).deps))).toBe('connection_unreachable')
    expect(await failure(listOpenAiModels(TOKEN, fetcher(json({ data: [] })).deps))).toBe('connection_no_models')
  })
})
