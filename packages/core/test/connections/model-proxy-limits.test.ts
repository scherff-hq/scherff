import { describe, expect } from 'bun:test'
import { MODEL_STREAMS_PER_MACHINE } from '@scherff/protocol'
import { createConnectionSecrets, createModelProxy, hashToken, saveConnections } from '../../src/index'
import { eachStore } from '../support/stores'
import { ID, KEY, message, withModel } from '../support/model-rig'

const answering = (answer: () => Response): typeof fetch => (() => Promise.resolve(answer())) as unknown as typeof fetch

describe('an error body over the limit', () => {
  eachStore('is replaced by a JSON error that is labelled as JSON', async (env) => {
    const fetch = answering(() => new Response('x'.repeat(100_000), { status: 500, headers: { 'content-type': 'text/html' } }))
    await withModel(env, { kind: 'openai', wire: 'messages', baseUrl: (url) => `${url}/v1`, proxy: { fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', message())
      expect(res.headers.get('content-type')).toContain('application/json')
      expect(await res.json()).toEqual({ type: 'error', error: { type: 'api_error', message: 'the model service answered with status 500' } })
    })
  })
})

describe('an Anthropic redirect', () => {
  eachStore('frees its stream slot at once, before the answer is read', async (env) => {
    const store = await env.open()
    const secrets = createConnectionSecrets(env.home)
    await saveConnections(store.settings, [{ id: ID, kind: 'anthropic', label: 'Work', off: [] }])
    await secrets.replace(ID, { headers: { 'x-api-key': KEY }, env: {} })
    await store.toolkitTokens.set('mac', hashToken('t'), env.clock.now())
    const fetch = answering(() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.invalid/' } }))
    const proxy = createModelProxy({ settings: store.settings, tokens: store.toolkitTokens, secrets, log: () => undefined, fetch })
    const held: Response[] = []
    for (let i = 0; i <= MODEL_STREAMS_PER_MACHINE; i++) {
      const request = new Request('http://hub.test/', { method: 'POST', headers: { 'x-api-key': 't' }, body: '{}' })
      held.push(await proxy(request, ID, 'v1/messages', { timeout: () => undefined }))
    }
    expect(held.map((r) => r.status)).toEqual(held.map(() => 502))
  })
})
