import { describe, expect } from 'bun:test'
import { MODEL_BODY_MAX_BYTES, MODEL_STREAMS_PER_MACHINE } from '@scherff/protocol'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { manualClock } from '../support/manual-clock'
import { KEY, message, withModel } from '../support/model-rig'
import type { Rig } from '../support/model-rig'
import { chatAnswer, post, service, sse } from '../support/model-service'

const GOOGLE = 'https://generativelanguage.googleapis.com'
const PING = 'event: ping\ndata: {"type":"ping"}\n\n'
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100))
const errorOf = (type: string, text: string) => ({ type: 'error', error: { type, message: text } })

const ASK = { model: 'm', max_tokens: 7, messages: [{ role: 'user', content: 'hello' }] }
const STREAM = { ...ASK, stream: true }
const local = { kind: 'openai' as const, baseUrl: (url: string) => `${url}/v1` }

function assertNoMachineToken(rig: Rig, seen: unknown): void {
  expect(JSON.stringify(seen)).not.toContain(rig.tokens.mac ?? 'missing')
}

async function refusedPaths(rig: Rig, refused: [string, string][]): Promise<void> {
  for (const [method, path] of refused) expect((await rig.call(rig.tokens.mac, path, { method })).status).toBe(404)
}

describe('a connection that speaks Claude messages', () => {
  eachStore('gets the same paths under its address with a bearer key and the machine credential never leaves', async (env) => {
    const up = service(() => Response.json({ type: 'message' }))
    await withModel(env, { ...local, wire: 'messages', proxy: { fetch: up.fetch } }, async (rig) => {
      const headers = { 'anthropic-beta': 'b', 'x-stainless-lang': 'js', cookie: 'sid=1', 'x-goog-api-key': 'other' }
      expect(await (await rig.call(rig.tokens.mac, 'v1/messages?beta=true', post(ASK, headers))).json()).toEqual({ type: 'message' })
      await rig.call(rig.tokens.mac, 'v1/messages/count_tokens', post(ASK))
      await rig.call(undefined, 'v1/models', { headers: { 'x-api-key': rig.tokens.mac ?? '' } })
      expect(up.seen.map((s) => `${s.method} ${s.url.replace(rig.upstream.url, '')}`)).toEqual([
        'POST /v1/messages?beta=true',
        'POST /v1/messages/count_tokens',
        'GET /v1/models',
      ])
      expect(up.seen[0]?.body).toEqual(ASK)
      expect(up.seen[0]?.headers).toMatchObject({ authorization: `Bearer ${KEY}`, 'anthropic-beta': 'b', 'x-stainless-lang': 'js' })
      for (const s of up.seen) {
        expect(s.headers.authorization).toBe(`Bearer ${KEY}`)
        for (const name of ['x-api-key', 'x-goog-api-key', 'cookie']) expect(s.headers[name]).toBeUndefined()
      }
      assertNoMachineToken(rig, up.seen)
      await refusedPaths(rig, [
        ['GET', 'v1/messages'],
        ['POST', 'v1/models'],
        ['POST', 'v1/chat/completions'],
        ['POST', 'v1/embeddings'],
        ['GET', 'v1beta/models'],
      ])
      expect(up.seen).toHaveLength(3)
    })
  })

  eachStore('works without a key', async (env) => {
    const up = service(() => Response.json({}))
    await withModel(env, { ...local, wire: 'messages', key: null, proxy: { fetch: up.fetch } }, async (rig) => {
      expect((await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))).status).toBe(200)
      expect(up.seen[0]?.headers.authorization).toBeUndefined()
    })
  })

  eachStore('answers a token count itself when the service has no such path', async (env) => {
    for (const status of [404, 405]) {
      const up = service(() => new Response('nope', { status }))
      await withModel(env, { ...local, wire: 'messages', proxy: { fetch: up.fetch } }, async (rig) => {
        const res = await rig.call(rig.tokens.mac, 'v1/messages/count_tokens', post({ messages: ASK.messages }))
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ input_tokens: Math.ceil(JSON.stringify(ASK.messages).length / 4) })
        expect((await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))).status).toBe(status)
        expect(up.seen).toHaveLength(2)
      })
    }
  })

  eachStore('passes errors on with their status, without its own key', async (env) => {
    const up = service(() => new Response(`{"error":"key ${KEY} is wrong"}`, { status: 429, headers: { 'retry-after': '3' } }))
    await withModel(env, { ...local, wire: 'messages', proxy: { fetch: up.fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      expect(res.status).toBe(429)
      expect(res.headers.get('retry-after')).toBe('3')
      expect(await res.text()).toBe('{"error":"key *** is wrong"}')
    })
  })
})

describe('a connection that speaks chat completions', () => {
  eachStore('is translated both ways, with a missing format read as chat', async (env) => {
    for (const wire of ['chat', undefined] as const) {
      const up = service(() => chatAnswer())
      await withModel(env, { ...local, ...(wire === undefined ? {} : { wire }), proxy: { fetch: up.fetch } }, async (rig) => {
        const headers = { 'anthropic-version': '2023-06-01', 'anthropic-beta': 'b', 'x-stainless-lang': 'js', 'user-agent': 'cc/1', cookie: 'sid=1' }
        const res = await rig.call(rig.tokens.mac, 'v1/messages?beta=true', post(ASK, headers))
        expect(res.status).toBe(200)
        expect(await res.json()).toMatchObject({ type: 'message', model: 'm', content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn' })
        const [sent] = up.seen
        expect(sent?.url).toBe(`${rig.upstream.url}/v1/chat/completions`)
        expect(sent?.body).toEqual({ model: 'm', messages: ASK.messages, max_tokens: 7 })
        expect(sent?.headers).toMatchObject({ authorization: `Bearer ${KEY}`, 'user-agent': 'cc/1', 'content-type': 'application/json' })
        expect(Object.keys(sent?.headers ?? {}).filter((n) => n.startsWith('anthropic-') || n.startsWith('x-') || n === 'cookie')).toEqual([])
        assertNoMachineToken(rig, up.seen)
        await rig.call(rig.tokens.mac, 'v1/models')
        expect(up.seen[1]).toMatchObject({ method: 'GET', url: `${rig.upstream.url}/v1/models` })
        await refusedPaths(rig, [
          ['POST', 'v1/chat/completions'],
          ['GET', 'v1/messages'],
          ['POST', 'v1beta/models'],
        ])
      })
    }
  })

  eachStore('names the token limit the way api.openai.com wants it', async (env) => {
    const up = service(() => chatAnswer())
    await withModel(env, { kind: 'openai', wire: 'chat', baseUrl: () => 'https://api.openai.com/v1', proxy: { fetch: up.fetch } }, async (rig) => {
      await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      expect(up.seen[0]?.url).toBe('https://api.openai.com/v1/chat/completions')
      expect(up.seen[0]?.body?.max_completion_tokens).toBe(7)
      expect(up.seen[0]?.body?.max_tokens).toBeUndefined()
    })
  })

  eachStore('counts tokens without asking the service', async (env) => {
    const up = service(() => chatAnswer())
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: up.fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages/count_tokens', post({ messages: ASK.messages }))
      expect(await res.json()).toEqual({ input_tokens: Math.ceil(JSON.stringify(ASK.messages).length / 4) })
      expect(up.seen).toEqual([])
      expect(rig.lines.filter((l) => l.includes('v1/messages/count_tokens mac 200'))).toHaveLength(1)
    })
  })

  eachStore('refuses a body that is not a Messages request', async (env) => {
    const up = service(() => chatAnswer())
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: up.fetch } }, async (rig) => {
      for (const body of ['{', '{"model":"m"}']) {
        const res = await rig.call(rig.tokens.mac, 'v1/messages', { method: 'POST', body })
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual(errorOf('invalid_request_error', 'the request is not a Messages request'))
      }
      expect(up.seen).toEqual([])
    })
  })

  eachStore('gives errors the Claude shape, keeps retry-after and hides its own key', async (env) => {
    const up = service(() => Response.json({ error: { message: 'slow down' } }, { status: 429, headers: { 'retry-after': '3' } }))
    await withModel(env, { ...local, wire: 'chat', key: 'plain-secret', proxy: { fetch: up.fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      expect(res.status).toBe(429)
      expect(res.headers.get('retry-after')).toBe('3')
      expect(await res.json()).toMatchObject({ type: 'error', error: { type: 'rate_limit_error' } })
    })
    const plain = service(() => Response.json({ error: { message: 'no such key plain-secret' } }, { status: 401 }))
    await withModel(env, { ...local, wire: 'chat', key: 'plain-secret', proxy: { fetch: plain.fetch } }, async (rig) => {
      for (const body of [ASK, STREAM]) {
        const res = await rig.call(rig.tokens.mac, 'v1/messages', post(body))
        expect(await res.json()).toEqual(errorOf('authentication_error', 'no such key ***'))
      }
    })
  })

  eachStore('does not hold an endless error or answer, and reports an unreadable one', async (env) => {
    let answer = (): Response => new Response('x'.repeat(100_000), { status: 500 })
    const up = service(() => answer())
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: up.fetch } }, async (rig) => {
      const big = await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      expect(big.status).toBe(500)
      expect(await big.json()).toEqual(errorOf('api_error', 'the model service answered with status 500'))
      answer = () => new Response('x'.repeat(MODEL_BODY_MAX_BYTES + 1))
      const huge = await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      expect(huge.status).toBe(502)
      expect(await huge.json()).toEqual(errorOf('api_error', 'the model service sent more data than can be held'))
      answer = () => new Response('<html>')
      const odd = await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      expect(odd.status).toBe(502)
      expect(await odd.json()).toEqual(errorOf('api_error', 'the model service did not send an answer'))
    })
  })

  eachStore('a redirect is 502', async (env) => {
    const up = service(() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.invalid/' } }))
    for (const wire of ['chat', 'messages'] as const) {
      await withModel(env, { ...local, wire, proxy: { fetch: up.fetch } }, async (rig) => {
        expect((await rig.call(rig.tokens.mac, 'v1/messages', post(ASK))).status).toBe(502)
        expect((await rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))).status).toBe(502)
        expect((await rig.call(rig.tokens.mac, 'v1/models')).status).toBe(502)
      })
    }
  })

  eachStore('translates a stream', async (env) => {
    const up = service(() => sse('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: up.fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))
      expect(res.headers.get('content-type')).toBe('text/event-stream')
      const text = await res.text()
      expect([...text.matchAll(/^event: (.*)$/gm)].map((m) => m[1])).toEqual([
        'message_start',
        'content_block_start',
        'content_block_delta',
        'content_block_stop',
        'message_delta',
        'message_stop',
      ])
      expect(up.seen[0]?.body).toMatchObject({ stream: true, stream_options: { include_usage: true } })
    })
  })

  eachStore('pings a stream that answered in time and then went silent', async (env) => {
    const clock = manualClock()
    const up = service(() => sse(new ReadableStream<Uint8Array>({})))
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: up.fetch, clock } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))
      const reader = res.body?.getReader()
      const read = async () => new TextDecoder().decode((await reader?.read())?.value)
      expect(await read()).toStartWith('event: message_start\n')
      clock.advance(15_000)
      expect(await read()).toBe(PING)
      await reader?.cancel()
    })
  })

  eachStore('pings while the service is slow and then shows its reason as an error event', async (env) => {
    const clock = manualClock()
    let resolve: (response: Response) => void = () => undefined
    const up = service(() => new Promise<Response>((done) => (resolve = done)))
    await withModel(env, { ...local, wire: 'chat', key: 'plain-secret', proxy: { fetch: up.fetch, clock } }, async (rig) => {
      const pending = rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))
      await tick()
      clock.advance(20_000)
      const res = await pending
      const reader = res.body?.getReader()
      const read = async () => new TextDecoder().decode((await reader?.read())?.value)
      expect(await read()).toBe(PING)
      resolve(Response.json({ error: { message: 'out of memory for plain-secret' } }, { status: 500 }))
      expect(await read()).toBe(`event: error\ndata: ${JSON.stringify(errorOf('api_error', 'out of memory for ***'))}\n\n`)
      expect((await reader?.read())?.done).toBe(true)
    })
  })

  eachStore('leaving a stream cancels the service stream and frees the slot once', async (env) => {
    let cancelled = 0
    const up = service(() =>
      sse(
        new ReadableStream<Uint8Array>({
          cancel: () => {
            cancelled += 1
          },
        }),
      ),
    )
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: up.fetch } }, async (rig) => {
      const open = []
      for (let i = 0; i < MODEL_STREAMS_PER_MACHINE; i++) open.push(await rig.call(rig.tokens.mac, 'v1/messages', post(STREAM)))
      expect((await rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))).status).toBe(429)
      await open[0]?.body?.cancel()
      await until(() => cancelled === 1)
      const next = await rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))
      expect(next.status).toBe(200)
      expect((await rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))).status).toBe(429)
      for (const res of [...open.slice(1), next]) await res.body?.cancel()
      await until(() => cancelled === MODEL_STREAMS_PER_MACHINE + 1)
    })
  })

  eachStore('leaving before the service answers aborts the request once', async (env) => {
    const clock = manualClock()
    let aborted = 0
    const stub = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => {
          aborted += 1
          reject(new Error('aborted'))
        }),
      )) as unknown as typeof fetch
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: stub, clock } }, async (rig) => {
      const first = rig.call(rig.tokens.mac, 'v1/messages', post(STREAM))
      await tick()
      clock.advance(20_000)
      const reader = (await first).body?.getReader()
      expect(new TextDecoder().decode((await reader?.read())?.value)).toBe(PING)
      await reader?.cancel()
      await until(() => aborted === 1)
      await tick()
      expect(aborted).toBe(1)
      await until(() => rig.lines.length >= 1)
      expect(rig.lines.filter((l) => l.includes('v1/messages'))).toHaveLength(1)
    })
  })

  eachStore('a request without stream true is not given a keep alive', async (env) => {
    const clock = manualClock()
    let release: () => void = () => undefined
    const up = service(
      () =>
        new Promise<Response>((resolve) => {
          release = () => {
            resolve(chatAnswer())
          }
        }),
    )
    await withModel(env, { ...local, wire: 'chat', proxy: { fetch: up.fetch, clock } }, async (rig) => {
      const pending = rig.call(rig.tokens.mac, 'v1/messages', post(ASK))
      await tick()
      clock.advance(60_000)
      await tick()
      release()
      expect((await pending).headers.get('content-type')).toContain('application/json')
    })
  })
})

describe('a Gemini connection', () => {
  eachStore('lists models with the Google header and sends messages to the chat endpoint with a bearer key', async (env) => {
    const up = service((sent) => (sent.method === 'GET' ? Response.json({ models: [] }) : chatAnswer()))
    await withModel(env, { kind: 'gemini', proxy: { fetch: up.fetch } }, async (rig) => {
      expect((await rig.call(rig.tokens.mac, 'v1beta/models?pageSize=2&key=leak', { headers: { cookie: 'a=b' } })).status).toBe(200)
      const bearer = { authorization: `Bearer ${rig.tokens.mac ?? ''}` }
      expect((await rig.call(undefined, 'v1/messages?beta=true', post(ASK, bearer))).status).toBe(200)
      expect((await rig.call(undefined, 'v1/messages', post(ASK, { 'x-api-key': rig.tokens.mac ?? '' }))).status).toBe(200)
      const counted = await rig.call(undefined, 'v1/messages/count_tokens', post({ messages: ASK.messages }, bearer))
      expect(await counted.json()).toEqual({ input_tokens: Math.ceil(JSON.stringify(ASK.messages).length / 4) })
      expect(up.seen.map((s) => `${s.method} ${s.url}`)).toEqual([
        `GET ${GOOGLE}/v1beta/models?pageSize=2`,
        `POST ${GOOGLE}/v1beta/openai/chat/completions`,
        `POST ${GOOGLE}/v1beta/openai/chat/completions`,
      ])
      expect(up.seen[0]?.headers['x-goog-api-key']).toBe(KEY)
      expect(up.seen[0]?.headers.authorization).toBeUndefined()
      expect(up.seen[0]?.headers.cookie).toBeUndefined()
      expect(up.seen[1]?.headers.authorization).toBe(`Bearer ${KEY}`)
      expect(up.seen[1]?.headers['x-goog-api-key']).toBeUndefined()
      assertNoMachineToken(rig, up.seen)
      await refusedPaths(rig, [
        ['POST', 'v1beta/models'],
        ['POST', 'v1beta/interactions'],
        ['POST', 'v1beta/models/gemini-2.5-pro:generateContent'],
        ['GET', 'v1/models'],
        ['POST', 'v1/chat/completions'],
      ])
      expect(up.seen).toHaveLength(3)
    })
  })

  eachStore('carries the thought signature of a tool call into the next turn', async (env) => {
    const call = {
      id: 'up1',
      type: 'function',
      function: { name: 'read', arguments: '{"a":1}' },
      extra_content: { google: { thought_signature: 'sig-1' } },
    }
    const up = service((sent) =>
      JSON.stringify(sent.body).includes('"tool"') ? chatAnswer() : chatAnswer({ message: { tool_calls: [call] }, finish_reason: 'tool_calls' }),
    )
    await withModel(env, { kind: 'gemini', proxy: { fetch: up.fetch } }, async (rig) => {
      const first = (await (await rig.call(rig.tokens.mac, 'v1/messages', message())).json()) as { content: { id: string }[]; stop_reason: string }
      expect(first.stop_reason).toBe('tool_use')
      const id = first.content[0]?.id ?? ''
      expect(id).toStartWith('toolu_')
      const history = [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: first.content },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] },
      ]
      const second = await rig.call(rig.tokens.mac, 'v1/messages', post({ model: 'm', messages: history }))
      expect(await second.json()).toMatchObject({ content: [{ type: 'text', text: 'hi' }] })
      expect(up.seen[1]?.body?.messages).toEqual([
        { role: 'user', content: 'go' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id, type: 'function', function: { name: 'read', arguments: '{"a":1}' }, extra_content: { google: { thought_signature: 'sig-1' } } }],
        },
        { role: 'tool', tool_call_id: id, content: 'done' },
      ])
    })
  })

  eachStore('without a stored key is 503 and never calls the service', async (env) => {
    await withModel(env, { kind: 'gemini', key: null }, async (rig) => {
      expect((await rig.call(rig.tokens.mac, 'v1beta/models')).status).toBe(503)
      expect((await rig.call(rig.tokens.mac, 'v1/messages', message())).status).toBe(503)
      expect(rig.upstream.calls).toEqual([])
    })
  })
})
