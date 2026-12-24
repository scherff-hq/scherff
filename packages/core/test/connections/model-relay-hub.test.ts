import { describe, expect } from 'bun:test'
import { createConnectionSecrets, createModelRelay, saveConnections } from '../../src/index'
import type { StoredConnection } from '../../src/index'
import { service, sse } from '../support/model-service'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'

const ID = 'abcd1234'
const KEY = 'sk-ant-test-0000000000000000'
const BODY = { model: 'm', max_tokens: 5, stream: true, messages: [{ role: 'user', content: 'secret words' }] }

async function relayRig(env: StoreEnv, connection: Partial<StoredConnection>, answer: () => Response) {
  const store = await env.open()
  const secrets = createConnectionSecrets(env.home)
  await saveConnections(store.settings, [{ id: ID, kind: 'anthropic', label: 'Work', off: [], ...connection }])
  await secrets.replace(ID, { headers: { 'x-api-key': KEY }, env: {} })
  const model = service(answer)
  const lines: string[] = []
  const relay = createModelRelay({ settings: store.settings, tokens: store.toolkitTokens, secrets, log: (line) => lines.push(line), fetch: model.fetch })
  return { relay, model, lines }
}

const ask = (rig: Awaited<ReturnType<typeof relayRig>>, id = ID) => rig.relay.ask(id, BODY, new AbortController().signal)

describe('asking a model from inside the hub', () => {
  eachStore('the request goes out with the stored key, whatever machines the connection is off for', async (env) => {
    const rig = await relayRig(env, { off: ['mac', 'srv'] }, () => sse('data: {}\n\n'))
    const response = await ask(rig)
    expect([response.status, await response.text()]).toEqual([200, 'data: {}\n\n'])
    expect(rig.model.seen[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', method: 'POST', body: BODY })
    expect(rig.model.seen[0]?.headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01' })
    expect(rig.lines.join('\n')).toContain('model POST abcd1234 v1/messages @hub 200')
    expect(rig.lines.join('\n')).not.toContain('secret words')
    expect(rig.lines.join('\n')).not.toContain(KEY)
  })

  eachStore('an OpenAI compatible connection is translated as for a machine', async (env) => {
    const openai = { kind: 'openai' as const, baseUrl: 'https://api.example.com/v1' }
    const rig = await relayRig(env, openai, () => sse('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
    const response = await ask(rig)
    expect(await response.text()).toContain('"text_delta","text":"hi"')
    expect(rig.model.seen[0]?.url).toBe('https://api.example.com/v1/chat/completions')
    expect(rig.model.seen[0]?.headers.authorization).toBe(`Bearer ${KEY}`)
  })

  eachStore('a connection that is gone answers not found without any request', async (env) => {
    const rig = await relayRig(env, {}, () => sse(''))
    expect((await ask(rig, 'ffffffff')).status).toBe(404)
    expect(rig.model.seen).toEqual([])
  })
})
