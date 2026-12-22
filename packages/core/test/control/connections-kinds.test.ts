import { describe, expect } from 'bun:test'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'
import { until } from '../support/helpers'
import { ACCOUNTS, controlRig } from './support'
import { HUB, KEY, LOCAL, config, everythingStored, fakeModels, save, saved, sentOf, start, stored } from './connections-support'

describe('connection kinds', () => {
  eachStore('a Gemini key is checked on the Google service and stored with its context and without any address', async (env) => {
    const models = fakeModels()
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    const answer = await r.act({ type: 'connection.save', kind: 'gemini', label: 'Google', key: KEY, baseUrl: LOCAL, context: 1_000_000 })
    expect(answer).toEqual({ ok: true })
    expect(models.calls.map((c) => c.url)).toEqual(['https://generativelanguage.googleapis.com/v1beta/models?pageSize=1'])
    expect(new Headers(models.calls[0]?.init.headers).get('x-goog-api-key')).toBe(KEY)
    const [entry] = await stored(r)
    expect(entry).toMatchObject({ kind: 'gemini', label: 'Google', context: 1_000_000, off: [] })
    expect(entry?.baseUrl).toBeUndefined()
    expect((await r.control.connections.secrets.get(entry?.id ?? '')).headers).toEqual({ 'x-api-key': KEY })
    expect(await everythingStored(r)).not.toContain(KEY)
  })

  eachStore('an OpenAI compatible connection is checked at its own address, with or without a key', async (env) => {
    const models = fakeModels((url) => Response.json(url.endsWith('/models') ? { data: [{ id: 'm', context_length: 8000 }] } : { type: 'message' }))
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    expect(await r.act({ type: 'connection.save', kind: 'openai', label: 'Local', baseUrl: LOCAL })).toEqual({ ok: true })
    expect(await r.act({ type: 'connection.save', kind: 'openai', label: 'Keyed', baseUrl: LOCAL, key: KEY, context: 32_000 })).toEqual({ ok: true })
    expect(models.calls.map((c) => c.url)).toEqual([`${LOCAL}/models`, `${LOCAL}/messages`, `${LOCAL}/models`, `${LOCAL}/messages`])
    expect(new Headers(models.calls[0]?.init.headers).get('authorization')).toBeNull()
    expect(new Headers(models.calls[2]?.init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    const [local, keyed] = await stored(r)
    expect(local).toMatchObject({ kind: 'openai', baseUrl: LOCAL })
    expect(keyed).toMatchObject({ kind: 'openai', baseUrl: LOCAL, context: 32_000 })
    expect((await r.control.connections.secrets.get(local?.id ?? '')).headers).toEqual({})
    expect(JSON.stringify(await r.control.connections.panel())).not.toContain('127.0.0.1')
    expect(await everythingStored(r)).not.toContain(KEY)
  })

  eachStore('an address and a context are ignored for an Anthropic key', async (env) => {
    const models = fakeModels()
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    expect(await r.act({ ...save(), baseUrl: LOCAL, context: 5000 })).toEqual({ ok: true })
    expect(models.calls[0]?.url).toBe('https://api.anthropic.com/v1/models?limit=1')
    const [entry] = await stored(r)
    expect(entry?.baseUrl).toBeUndefined()
    expect(entry?.context).toBeUndefined()
  })

  eachStore('a check that fails stores nothing for any kind and an empty model list is told apart', async (env) => {
    let answer = (): Response => new Response('{}', { status: 401 })
    const r = await controlRig(env, { config, modelFetch: fakeModels(() => answer()).fetch })
    await r.up('mac', HUB)
    const google = { type: 'connection.save' as const, kind: 'gemini' as const, label: 'Google', key: KEY }
    const local = { type: 'connection.save' as const, kind: 'openai' as const, label: 'Local', baseUrl: LOCAL }
    expect(await r.act(google)).toEqual({ ok: false, code: 'connection_key_rejected' })
    expect(await r.act(local)).toEqual({ ok: false, code: 'connection_key_rejected' })
    answer = () => new Response('{}', { status: 502 })
    expect(await r.act(local)).toEqual({ ok: false, code: 'connection_unreachable' })
    answer = () => Response.json({ data: [] })
    expect(await r.act(local)).toEqual({ ok: false, code: 'connection_no_models' })
    answer = () => Response.json({ models: [] })
    expect(await r.act(google)).toEqual({ ok: false, code: 'connection_no_models' })
    expect(await stored(r)).toEqual([])
    expect(await r.store.settings.get('connections')).toBeUndefined()
    expect((await r.control.connections.secrets.get('00000000')).headers).toEqual({})
  })
})

describe('the format an OpenAI compatible service speaks', () => {
  const local = { type: 'connection.save' as const, kind: 'openai' as const, label: 'Local', baseUrl: LOCAL, key: KEY, context: 32_000 }
  const listed = () => Response.json({ data: [{ id: 'm' }] })
  type Reply = () => Response | Promise<Response>
  const json =
    (status: number, body: unknown = { error: { message: 'no' } }): Reply =>
    () =>
      Response.json(body, { status })
  const text =
    (status: number, body: string): Reply =>
    () =>
      new Response(body, { status })
  const down: Reply = () => Promise.reject(new Error('down'))
  const slow: Reply = () => Promise.reject(new DOMException('timed out', 'TimeoutError'))
  const service = (messages: Reply, chat: Reply) => fakeModels((url) => (url.endsWith('/models') ? listed() : url.endsWith('/messages') ? messages() : chat()))

  async function outcomes(env: StoreEnv, cases: [string, Reply, Reply][]): Promise<[string, string][]> {
    let current = service(down, down)
    const r = await controlRig(env, { config, modelFetch: ((url: string, init: RequestInit) => current.fetch(url, init)) as unknown as typeof fetch })
    await r.up('mac', HUB)
    const seen: [string, string][] = []
    for (const [name, messages, chat] of cases) {
      current = service(messages, chat)
      const before = (await stored(r)).length
      const answer = await r.act({ ...local, label: name })
      const list = await stored(r)
      expect(list.length).toBe(before + (answer.ok ? 1 : 0))
      seen.push([name, answer.ok ? (list.at(-1)?.wire ?? '') : answer.code])
    }
    return seen
  }

  const expecting = (cases: [string, Reply, Reply][], result: string): [string, string][] => cases.map(([name]) => [name, result])

  eachStore('is Claude messages when the address answers in that shape or with an error of its own', async (env) => {
    const cases: [string, Reply, Reply][] = [
      ['message', json(200, { type: 'message' }), down],
      ['error type', json(200, { type: 'error', error: {} }), down],
      ['claude 400', json(400, { type: 'error', error: { message: 'x' } }), down],
      ['plain object 422', json(422, { detail: 'x' }), down],
      ['llama.cpp', json(500, { error: { code: 500, message: "'messages' is required", type: 'server_error' } }), down],
    ]
    expect(await outcomes(env, cases)).toEqual(expecting(cases, 'messages'))
  })

  eachStore('is chat completions when messages is not spoken and chat is', async (env) => {
    const chat = json(400)
    const cases: [string, Reply, Reply][] = [
      ['404', json(404), chat],
      ['405', json(405), chat],
      ['501', json(501), chat],
      ['unexpected endpoint', json(200, { error: 'Unexpected endpoint or method.' }), chat],
      ['empty 200', json(200, {}), chat],
      ['html 200', text(200, '<html>'), chat],
      ['huge 200', json(200, { type: 'message', pad: 'x'.repeat(100_000) }), chat],
      ['string error 400', json(400, { error: 'x' }), chat],
      ['html 500', text(500, '<html>'), chat],
      ['array 400', json(400, [1]), chat],
      ['401 at messages', json(401), chat],
      ['403 at messages', json(403), chat],
      ['choices', json(404), json(200, { choices: [] })],
      ['error object', json(404), json(200, { error: { message: 'x' } })],
    ]
    expect(await outcomes(env, cases)).toEqual(expecting(cases, 'chat'))
  })

  eachStore('refuses a service that speaks neither', async (env) => {
    const cases: [string, Reply, Reply][] = [
      ['neither', json(404), json(404)],
      ['other methods', json(405), json(501)],
      ['empty 200', json(200, {}), json(200, {})],
      ['string errors', json(400, { error: 'x' }), json(400, { error: 'x' })],
      ['string error 200', json(404), json(200, { error: 'x' })],
    ]
    expect(await outcomes(env, cases)).toEqual(expecting(cases, 'connection_format_unsupported'))
  })

  eachStore('refuses a rejected key', async (env) => {
    const cases: [string, Reply, Reply][] = [
      ['chat 401', json(404), json(401)],
      ['chat 403', json(404), json(403)],
      ['both', json(401), json(401)],
      ['only messages 401', json(401), json(404)],
      ['only messages 403', json(403), json(200, {})],
    ]
    expect(await outcomes(env, cases)).toEqual(expecting(cases, 'connection_key_rejected'))
  })

  eachStore('refuses as unreachable a redirect, a busy or broken gateway and silence', async (env) => {
    const failing: [string, Reply][] = [
      ['302', text(302, '')],
      ['429', json(429)],
      ['502', json(502)],
      ['503', json(503)],
      ['504', json(504)],
      ['down', down],
      ['slow', slow],
    ]
    const cases: [string, Reply, Reply][] = [
      ...failing.map(([name, reply]): [string, Reply, Reply] => [`messages ${name}`, reply, json(400)]),
      ...failing.map(([name, reply]): [string, Reply, Reply] => [`chat ${name}`, json(404), reply]),
      ['401 then 503', json(401), json(503)],
    ]
    expect(await outcomes(env, cases)).toEqual(expecting(cases, 'connection_unreachable'))
  })

  eachStore('sends an empty request with the key and does not follow redirects, and nothing else learns the format', async (env) => {
    const models = service(json(404), json(400))
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    expect(await r.act(local)).toEqual({ ok: true })
    await r.up('new', { ...HUB, connectionKinds: ['openai'] })
    expect(models.calls.map((c) => c.url)).toEqual([`${LOCAL}/models`, `${LOCAL}/messages`, `${LOCAL}/chat/completions`])
    for (const { init } of models.calls.slice(1)) {
      expect([init.method, init.body, init.redirect]).toEqual(['POST', '{}', 'manual'])
      expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    }
    await until(() => (sentOf(r, 'new').at(-1)?.connections?.length ?? 0) >= 1)
    expect(JSON.stringify([sentOf(r, 'new').at(-1)?.connections, await r.control.connections.panel()])).not.toContain('wire')
  })
})

describe('the context size of an OpenAI compatible connection', () => {
  const local = { type: 'connection.save' as const, kind: 'openai' as const, label: 'Local', baseUrl: LOCAL }
  const service = (data: unknown[]) => fakeModels((url) => Response.json(url.endsWith('/models') ? { data } : { type: 'message' }))

  eachStore('is required when a listed model does not report one, before the format is checked', async (env) => {
    const models = service([{ id: 'a', context_length: 8000 }, { id: 'b' }])
    const r = await controlRig(env, { config, modelFetch: models.fetch })
    await r.up('mac', HUB)
    expect(await r.act(local)).toEqual({ ok: false, code: 'connection_context_required' })
    expect(models.calls.map((c) => c.url)).toEqual([`${LOCAL}/models`])
    expect(await stored(r)).toEqual([])
    expect(await r.act({ ...local, context: 32_000 })).toEqual({ ok: true })
  })

  eachStore('is not needed when every usable model reports one', async (env) => {
    const data = [
      { id: 'a', context_length: 8000 },
      { id: 'b', max_model_len: 8000 },
      { id: 'c', meta: { n_ctx: 8000 } },
      { id: 'not a model id' },
      { name: 'no id' },
    ]
    const r = await controlRig(env, { config, modelFetch: service(data).fetch })
    await r.up('mac', HUB)
    expect(await r.act(local)).toEqual({ ok: true })
  })
})

describe('a Gemini key that Google refuses', () => {
  const invalidKey = () =>
    Response.json(
      {
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          status: 'INVALID_ARGUMENT',
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' }],
        },
      },
      { status: 400 },
    )
  const google = { type: 'connection.save' as const, kind: 'gemini' as const, label: 'Google', key: KEY }

  eachStore('is told apart as a rejected key and stores nothing', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels(invalidKey).fetch })
    await r.up('mac', HUB)
    expect(await r.act(google)).toEqual({ ok: false, code: 'connection_key_rejected' })
    expect(await stored(r)).toEqual([])
  })

  eachStore('keeps any other 400 as unreachable', async (env) => {
    const other = () => Response.json({ error: { code: 400, message: 'Bad request', status: 'FAILED_PRECONDITION' } }, { status: 400 })
    const r = await controlRig(env, { config, modelFetch: fakeModels(other).fetch })
    await r.up('mac', HUB)
    expect(await r.act(google)).toEqual({ ok: false, code: 'connection_unreachable' })
    expect(await stored(r)).toEqual([])
  })
})

describe('delivery of kinds', () => {
  eachStore('a machine gets only the kinds it announced, an old agent only Anthropic, and never an address', async (env) => {
    const r = await controlRig(env, { config, modelFetch: fakeModels(() => Response.json({ type: 'message', data: [{ id: 'm' }] })).fetch })
    const anthropic = await saved(r)
    await r.act({ type: 'connection.save', kind: 'gemini', label: 'Google', key: KEY, context: 1_000_000 })
    await r.act({ type: 'connection.save', kind: 'openai', label: 'Local', baseUrl: LOCAL, context: 32_000 })
    const ids = Object.fromEntries((await stored(r)).map((c) => [c.kind, c.id]))
    await r.up('old', HUB)
    await r.up('mid', { ...HUB, connectionKinds: ['anthropic', 'gemini'] })
    await r.up('new', { ...HUB, connectionKinds: ['anthropic', 'gemini', 'openai', 'future'] })
    await until(() => sentOf(r, 'old').length >= 1 && sentOf(r, 'mid').length >= 1 && sentOf(r, 'new').length >= 1)
    expect(sentOf(r, 'old').at(-1)?.connections).toEqual([{ id: anthropic, kind: 'anthropic', label: 'Work key' }])
    expect(sentOf(r, 'mid').at(-1)?.connections).toEqual([
      { id: anthropic, kind: 'anthropic', label: 'Work key' },
      { id: ids.gemini ?? '', kind: 'gemini', label: 'Google', context: 1_000_000 },
    ])
    expect(sentOf(r, 'new').at(-1)?.connections).toEqual([
      { id: anthropic, kind: 'anthropic', label: 'Work key' },
      { id: ids.gemini ?? '', kind: 'gemini', label: 'Google', context: 1_000_000 },
      { id: ids.openai ?? '', kind: 'openai', label: 'Local', context: 32_000 },
    ])
    for (const machine of ['old', 'mid', 'new']) expect(JSON.stringify(sentOf(r, machine))).not.toContain('127.0.0.1')
    expect((await r.control.connections.panel())?.map((c) => c.context)).toEqual([undefined, 1_000_000, 32_000])
  })
})

describe('dashboard kinds', () => {
  eachStore('shows the kinds a machine announced', async (env) => {
    const r = await controlRig(env)
    await r.up('mac', { connectionKinds: ['anthropic', 'gemini'] })
    await r.up('old')
    const state = await r.control.dashboard.state()
    expect(state.machines.find((m) => m.id === 'mac')?.connectionKinds).toEqual(['anthropic', 'gemini'])
    expect(state.machines.find((m) => m.id === 'old')?.connectionKinds).toBeUndefined()
  })
})

describe('starting on a gemini or openai connection', () => {
  eachStore('an account of those kinds without a model is refused and nothing starts or is remembered', async (env) => {
    const r = await controlRig(env)
    const accounts = ['gemini', 'openai'].map((kind) => ({
      id: `${kind}1`,
      isDefault: false,
      label: kind,
      api: { kind, models: [{ id: 'm1', label: 'M' }], hub: true as const },
    }))
    await r.up('mac', { accounts: [...ACCOUNTS, ...accounts], connections: true })
    for (const { id } of accounts) expect(await r.act(start({ accountId: id }))).toEqual({ ok: false, code: 'connection_model_required' })
    await r.control.settled()
    expect(r.commands('mac', 'launch')).toEqual([])
    expect(await r.store.settings.get('lastAccount.mac')).toBeUndefined()
    expect(await r.act(start({ accountId: 'gemini1', model: 'm1' }))).toEqual({ ok: true })
  })
})
