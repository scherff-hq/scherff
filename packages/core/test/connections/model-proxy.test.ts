import type { Server } from 'bun'
import { randomBytes } from 'node:crypto'
import { describe, expect } from 'bun:test'
import { MODEL_BODY_MAX_BYTES, MODEL_STREAMS_PER_MACHINE, TOOLKIT_STREAMS_PER_MACHINE } from '@scherff/protocol'
import { createConnectionSecrets, createModelProxy, hashToken, saveConnections } from '../../src/index'
import type { ModelProxyDeps, StoredConnection } from '../../src/index'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'
import { withHub } from '../support/ws'

const KEY = 'sk-ant-test-0000000000000000'
const ID = 'abcd1234'
const PROMPT = 'tell me a secret prompt text'

interface Seen {
  method: string
  path: string
  search: string
  headers: Record<string, string>
  body: string
}

interface Upstream {
  url: string
  calls: Seen[]
  aborted: number
  open: number
  gate: Promise<void>
  release(): void
  stop(): void
}

function fakeUpstream(): Upstream {
  const calls: Seen[] = []
  let open = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const upstream: Upstream = {
    url: '',
    calls,
    aborted: 0,
    open: 0,
    gate,
    release: () => {
      open()
    },
    stop: () => {
      void server.stop(true)
    },
  }
  const server: Server<unknown> = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url)
      const body = await req.text()
      calls.push({ method: req.method, path: url.pathname, search: url.search, headers: Object.fromEntries(req.headers), body })
      if (url.pathname === '/v1/limited')
        return new Response('{"type":"error"}', { status: 429, headers: { 'retry-after': '17', 'content-type': 'application/json' } })
      if (url.pathname === '/v1/refused') return new Response('{"type":"error"}', { status: 401, headers: { 'content-type': 'application/json' } })
      if (url.pathname === '/v1/redirect') return new Response(null, { status: 302, headers: { location: 'https://elsewhere.invalid/' } })
      if (url.pathname === '/v1/models') return Response.json({ data: [{ id: 'm' }] }, { headers: { 'set-cookie': 'a=b', 'request-id': 'r1' } })
      const pause = Number(url.searchParams.get('pause') ?? 0)
      if (url.searchParams.has('stream')) {
        const encoder = new TextEncoder()
        upstream.open += 1
        req.signal.addEventListener('abort', () => {
          upstream.aborted += 1
          upstream.open -= 1
        })
        return new Response(
          new ReadableStream<Uint8Array>({
            async start(controller) {
              controller.enqueue(encoder.encode('data: one\n\n'))
              if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause))
              else await gate
              if (!req.signal.aborted) {
                controller.enqueue(encoder.encode('data: two\n\n'))
                controller.close()
              }
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        )
      }
      return new Response('{"type":"message"}', { headers: { 'content-type': 'application/json', 'request-id': 'r2' } })
    },
  })
  upstream.url = `http://127.0.0.1:${String(server.port)}`
  return upstream
}

interface Rig {
  base: string
  upstream: Upstream
  lines: string[]
  tokens: Record<string, string>
  call(token: string | undefined, path: string, init?: RequestInit, id?: string): Promise<Response>
}

const message = (over: RequestInit = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'anthropic-beta': 'x-beta' },
  body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: PROMPT }] }),
  ...over,
})

async function withModel(env: StoreEnv, setup: { off?: string[]; proxy?: Partial<ModelProxyDeps> }, fn: (rig: Rig) => Promise<void>): Promise<void> {
  const upstream = fakeUpstream()
  const store = await env.open()
  const secrets = createConnectionSecrets(env.home)
  const lines: string[] = []
  const list: StoredConnection[] = [{ id: ID, kind: 'anthropic', label: 'Work', off: setup.off ?? [] }] as StoredConnection[]
  await saveConnections(store.settings, list)
  await secrets.replace(ID, { headers: { 'x-api-key': KEY }, env: {} })
  const tokens: Record<string, string> = {}
  try {
    await withHub(
      env,
      {
        model: createModelProxy({
          settings: store.settings,
          tokens: store.toolkitTokens,
          secrets,
          log: (line) => lines.push(line),
          upstream: upstream.url,
          ...setup.proxy,
        }),
      },
      async (hub) => {
        for (const machine of ['mac', 'srv']) {
          tokens[machine] = randomBytes(16).toString('hex')
          await store.toolkitTokens.set(machine, hashToken(tokens[machine] ?? ''), env.clock.now())
        }
        await fn({
          base: hub.base,
          upstream,
          lines,
          tokens,
          call: (token, path, init = {}, id = ID) =>
            fetch(`${hub.base}/agent/model/${id}/${path}`, {
              ...init,
              headers: { ...(token === undefined ? {} : { 'x-api-key': token }), ...(init.headers as Record<string, string> | undefined) },
            }),
        })
      },
    )
  } finally {
    upstream.stop()
  }
}

describe('model proxy', () => {
  eachStore('the stored key replaces the machine credential', async (env) => {
    await withModel(env, {}, async (rig) => {
      const res = await rig.call(
        rig.tokens.mac,
        'v1/messages?beta=true',
        message({ headers: { ...(message().headers as object), cookie: 'sid=1', 'x-other': 'no', 'x-stainless-lang': 'js', 'user-agent': 'cc/1' } }),
      )
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('{"type":"message"}')
      const call = rig.upstream.calls[0]
      expect(call?.path).toBe('/v1/messages')
      expect(call?.search).toBe('?beta=true')
      expect(call?.headers['x-api-key']).toBe(KEY)
      expect(call?.headers.authorization).toBeUndefined()
      expect(call?.headers['anthropic-version']).toBe('2023-06-01')
      expect(call?.headers['anthropic-beta']).toBe('x-beta')
      expect(call?.headers['x-stainless-lang']).toBe('js')
      expect(call?.headers['user-agent']).toBe('cc/1')
      expect(call?.headers.cookie).toBeUndefined()
      expect(call?.headers['x-other']).toBeUndefined()
      expect(JSON.stringify(call?.headers)).not.toContain(rig.tokens.mac ?? 'missing')
      expect(res.headers.get('request-id')).toBe('r2')
    })
  })

  eachStore('a bearer credential also works', async (env) => {
    await withModel(env, {}, async (rig) => {
      const res = await rig.call(undefined, 'v1/models', { headers: { authorization: `Bearer ${rig.tokens.mac ?? ''}` } })
      expect(res.status).toBe(200)
      expect(res.headers.get('set-cookie')).toBeNull()
    })
  })

  eachStore(
    'a streamed answer arrives piece by piece and survives a pause longer than the idle timeout',
    async (env) => {
      const upstream = fakeUpstream()
      const store = await env.open()
      const secrets = createConnectionSecrets(env.home)
      await saveConnections(store.settings, [{ id: ID, kind: 'anthropic', label: 'Work', off: [] }] as StoredConnection[])
      await secrets.replace(ID, { headers: { 'x-api-key': KEY }, env: {} })
      const token = randomBytes(16).toString('hex')
      await store.toolkitTokens.set('mac', hashToken(token), env.clock.now())
      const proxy = createModelProxy({ settings: store.settings, tokens: store.toolkitTokens, secrets, log: () => undefined, upstream: upstream.url })
      const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 1, fetch: (req, srv) => proxy(req, ID, 'v1/messages', srv) })
      try {
        const res = await fetch(`http://127.0.0.1:${String(server.port)}/?stream=1&pause=4500`, { method: 'POST', headers: { 'x-api-key': token }, body: '{}' })
        const reader = res.body?.getReader()
        const first = await reader?.read()
        expect(new TextDecoder().decode(first?.value)).toBe('data: one\n\n')
        const second = await reader?.read()
        expect(new TextDecoder().decode(second?.value)).toBe('data: two\n\n')
        expect((await reader?.read())?.done).toBe(true)
      } finally {
        void server.stop(true)
        upstream.stop()
      }
    },
    20000,
  )

  eachStore('aborting the client aborts the upstream in the middle of the stream', async (env) => {
    await withModel(env, {}, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages?stream=1', message())
      const reader = res.body?.getReader()
      expect(new TextDecoder().decode((await reader?.read())?.value)).toBe('data: one\n\n')
      await reader?.cancel()
      await until(() => rig.upstream.aborted === 1)
    })
  })

  eachStore('aborting the client before the upstream headers arrive aborts the upstream and frees the slot', async (env) => {
    let aborted = 0
    let hang = true
    const stub = ((_input: unknown, init?: RequestInit) =>
      hang
        ? new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () => {
              aborted += 1
              reject(new Error('aborted'))
            }),
          )
        : Promise.resolve(new Response('{}'))) as unknown as typeof fetch
    await withModel(env, { proxy: { fetch: stub } }, async (rig) => {
      const controllers = Array.from({ length: MODEL_STREAMS_PER_MACHINE }, () => new AbortController())
      const pending = controllers.map((c) => rig.call(rig.tokens.mac, 'v1/messages', message({ signal: c.signal })).catch(() => undefined))
      await new Promise((resolve) => setTimeout(resolve, 300))
      hang = false
      expect((await rig.call(rig.tokens.mac, 'v1/messages', message())).status).toBe(429)
      for (const c of controllers) c.abort()
      await Promise.all(pending)
      await until(() => aborted === MODEL_STREAMS_PER_MACHINE)
      expect((await rig.call(rig.tokens.mac, 'v1/messages', message())).status).toBe(200)
    })
  })

  eachStore('the stream slot is freed when the client leaves', async (env) => {
    await withModel(env, {}, async (rig) => {
      for (let round = 0; round < 3; round++) {
        const open = []
        for (let i = 0; i < MODEL_STREAMS_PER_MACHINE; i++) {
          const res = await rig.call(rig.tokens.mac, 'v1/messages?stream=1', message())
          expect(res.status).toBe(200)
          open.push(res)
        }
        const over = await rig.call(rig.tokens.mac, 'v1/messages?stream=1', message())
        expect(over.status).toBe(429)
        for (const res of open) await res.body?.cancel()
        await until(async () => (await rig.call(rig.tokens.mac, 'v1/models')).status === 200 && rig.upstream.open === 0)
      }
    })
  })

  eachStore('a wrong credential is 401 and a switched off machine is 404, without an upstream call', async (env) => {
    await withModel(env, { off: ['srv'] }, async (rig) => {
      for (const token of [undefined, 'nope']) {
        const res = await rig.call(token, 'v1/messages', message())
        expect(res.status).toBe(401)
        expect(await res.json()).toMatchObject({ type: 'error', error: { type: 'authentication_error' } })
      }
      const off = await rig.call(rig.tokens.srv, 'v1/messages', message())
      expect(off.status).toBe(404)
      expect(await off.json()).toMatchObject({ type: 'error', error: { type: 'not_found_error' } })
      expect((await rig.call(rig.tokens.mac, 'v1/messages', message(), 'deadbeef')).status).toBe(404)
      expect(rig.upstream.calls).toEqual([])
      expect((await rig.call(rig.tokens.mac, 'v1/messages', message())).status).toBe(200)
    })
  })

  eachStore('only the three paths are forwarded', async (env) => {
    await withModel(env, {}, async (rig) => {
      expect((await rig.call(rig.tokens.mac, 'v1/messages/count_tokens', message())).status).toBe(200)
      expect((await rig.call(rig.tokens.mac, 'v1/models')).status).toBe(200)
      expect(rig.upstream.calls.length).toBe(2)
      const refused: [string, string][] = [
        ['GET', 'v1/messages'],
        ['POST', 'v1/models'],
        ['POST', 'v1/complete'],
        ['GET', 'v1/organizations'],
        ['POST', 'v1/messages/batches'],
        ['DELETE', 'v1/messages'],
        ['POST', 'v1/../v1/messages/x'],
      ]
      for (const [method, path] of refused) expect((await rig.call(rig.tokens.mac, path, { method })).status).toBe(404)
      expect(rig.upstream.calls.length).toBe(2)
    })
  })

  eachStore('429 with retry-after and 401 pass through unchanged', async (env) => {
    for (const [status, headers] of [
      [429, { 'retry-after': '17', 'content-type': 'application/json' }],
      [401, { 'content-type': 'application/json' }],
    ] as const) {
      const stub = (() => Promise.resolve(new Response('{"type":"error"}', { status, headers }))) as unknown as typeof fetch
      await withModel(env, { proxy: { fetch: stub } }, async (rig) => {
        const res = await rig.call(rig.tokens.mac, 'v1/messages', message())
        expect(res.status).toBe(status)
        expect(res.headers.get('retry-after')).toBe(status === 429 ? '17' : null)
        expect(await res.text()).toBe('{"type":"error"}')
      })
    }
  })

  eachStore('a redirect is 502 and an unreachable upstream is 503', async (env) => {
    await withModel(
      env,
      {
        proxy: {
          fetch: (() => Promise.resolve(new Response(null, { status: 302, headers: { location: 'https://elsewhere.invalid/' } }))) as unknown as typeof fetch,
        },
      },
      async (rig) => {
        expect((await rig.call(rig.tokens.mac, 'v1/messages', message())).status).toBe(502)
      },
    )
    await withModel(env, { proxy: { fetch: (() => Promise.reject(new Error('down'))) as unknown as typeof fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', message())
      expect(res.status).toBe(503)
      expect(await res.json()).toMatchObject({ type: 'error', error: { type: 'api_error' } })
    })
  })

  eachStore('twenty streams at once from one machine are accepted and the limit is separate from the toolkit one', async (env) => {
    expect(MODEL_STREAMS_PER_MACHINE).toBeGreaterThanOrEqual(20)
    await withModel(env, {}, async (rig) => {
      const open = []
      for (let i = 0; i < Math.max(20, TOOLKIT_STREAMS_PER_MACHINE + 1); i++) {
        const res = await rig.call(rig.tokens.mac, 'v1/messages?stream=1', message())
        expect(res.status).toBe(200)
        open.push(res)
      }
      for (const res of open) await res.body?.cancel()
    })
  })

  eachStore('a body over MODEL_BODY_MAX_BYTES is 413', async (env) => {
    await withModel(env, {}, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(MODEL_BODY_MAX_BYTES + 1),
      })
      expect(res.status).toBe(413)
      expect(await res.json()).toMatchObject({ type: 'error', error: { type: 'request_too_large' } })
      expect(rig.upstream.calls).toEqual([])
    })
  })

  eachStore('no log line contains the key, the credential or the prompt', async (env) => {
    await withModel(env, {}, async (rig) => {
      await rig.call(rig.tokens.mac, 'v1/messages', message())
      await rig.call(rig.tokens.mac, 'v1/messages?stream=1', message()).then((res) => res.body?.cancel())
      await rig.call('nope', 'v1/messages', message())
      await until(() => rig.lines.length >= 3)
      const all = rig.lines.join('\n')
      expect(all).toContain(`model POST ${ID} v1/messages mac 200`)
      for (const secret of [KEY, rig.tokens.mac ?? 'x', 'nope', PROMPT]) expect(all).not.toContain(secret)
    })
  })
})
