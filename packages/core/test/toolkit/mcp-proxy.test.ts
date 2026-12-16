import { describe, expect } from 'bun:test'
import { TOOLKIT_BODY_MAX_BYTES, TOOLKIT_STREAMS_PER_MACHINE } from '@scherff/protocol'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { remote, withProxy } from './support'

const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify(body),
})

const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }

async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, text: string): Promise<string> {
  let seen = ''
  while (!seen.includes(text)) {
    const { done, value } = await reader.read()
    if (done) break
    seen += new TextDecoder().decode(value)
  }
  return seen
}

describe('mcp proxy', () => {
  eachStore('a JSON-RPC call reaches the upstream with the stored header and without client credentials', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const res = await rig.call('dpb', rig.tokens.mac, post(initialize, { cookie: 'sid=1', 'x-other': 'no', 'mcp-protocol-version': '2025-06-18' }))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } })
      const call = rig.upstream.calls[0]
      expect(call?.headers.authorization).toBe('Bearer upstream-secret')
      expect(call?.headers.cookie).toBeUndefined()
      expect(call?.headers['x-other']).toBeUndefined()
      expect(call?.headers['mcp-protocol-version']).toBe('2025-06-18')
      expect(call?.headers['content-type']).toBe('application/json')
      expect(JSON.parse(call?.body ?? '{}')).toEqual(initialize)
      expect(res.headers.get('x-upstream')).toBe('yes')
      expect(res.headers.get('set-cookie')).toBeNull()
      expect(res.headers.get('www-authenticate')).toBeNull()
    })
  })

  eachStore('the toolkit token is required and a wrong or missing one is a plain 401 without a login challenge', async (env) => {
    await withProxy(env, {}, async (rig) => {
      for (const token of [undefined, 'nope']) {
        const res = await rig.call('dpb', token, post(initialize))
        expect(res.status).toBe(401)
        expect(res.headers.get('www-authenticate')).toBeNull()
      }
      expect(rig.upstream.calls).toEqual([])
    })
  })

  eachStore('removing the machine token stops its calls at once', async (env) => {
    await withProxy(env, {}, async (rig) => {
      expect((await rig.call('dpb', rig.tokens.mac, post(initialize))).status).toBe(200)
      await (await env.open()).toolkitTokens.remove('mac')
      expect((await rig.call('dpb', rig.tokens.mac, post(initialize))).status).toBe(401)
      expect((await rig.call('dpb', rig.tokens.srv, post(initialize))).status).toBe(200)
    })
  })

  eachStore('an unknown server is 404 and unsupported methods are 405', async (env) => {
    await withProxy(env, {}, async (rig) => {
      expect((await rig.call('other', rig.tokens.mac, post(initialize))).status).toBe(404)
      expect((await rig.call('dpb', rig.tokens.mac, { method: 'PUT' })).status).toBe(405)
      expect((await rig.call('dpb/extra', rig.tokens.mac, post(initialize))).status).toBe(404)
    })
  })

  eachStore('an upstream event stream arrives unbuffered and an upstream 405 on GET is passed through', async (env) => {
    await withProxy(
      env,
      { entries: (url) => [remote({ upstreamUrl: `${url}/mcp` }), remote({ id: 'closed', name: 'closed', upstreamUrl: `${url}/closed`, auth: 'none' })] },
      async (rig) => {
        const res = await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream' } })
        expect(res.headers.get('content-type')).toBe('text/event-stream')
        const reader = res.body?.getReader()
        if (reader === undefined) throw new Error('no body')
        expect(await readUntil(reader, 'first')).toContain('data: first')
        rig.upstream.release()
        expect(await readUntil(reader, 'second')).toContain('data: second')
        const closed = await rig.call('closed', rig.tokens.mac, { headers: { accept: 'text/event-stream' } })
        expect(closed.status).toBe(405)
        expect(closed.headers.get('allow')).toBe('POST')
      },
    )
  })

  eachStore(
    'a stream that stays silent for more than ten seconds is not cut by the hub',
    async (env) => {
      await withProxy(env, { entries: (url) => [remote({ upstreamUrl: `${url}/mcp?delay=11500` })] }, async (rig) => {
        const res = await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream' } })
        const reader = res.body?.getReader()
        if (reader === undefined) throw new Error('no body')
        expect(await readUntil(reader, 'first')).toContain('first')
        expect(await readUntil(reader, 'second')).toContain('second')
      })
    },
    30_000,
  )

  eachStore('Last-Event-ID is forwarded to the upstream', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const res = await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream', 'last-event-id': '41' } })
      const reader = res.body?.getReader()
      if (reader === undefined) throw new Error('no body')
      expect(await readUntil(reader, 'first')).toContain('first after 41')
      await reader.cancel()
    })
  })

  eachStore('the upstream session id goes back to the client and is bound to the machine that started it', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const started = await rig.call('dpb', rig.tokens.mac, post(initialize))
      const session = started.headers.get('mcp-session-id') ?? ''
      expect(session).toStartWith('up-')
      const same = await rig.call('dpb', rig.tokens.mac, post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'mcp-session-id': session }))
      expect(same.status).toBe(200)
      expect(rig.upstream.calls.at(-1)?.headers['mcp-session-id']).toBe(session)
      const other = await rig.call('dpb', rig.tokens.srv, post({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, { 'mcp-session-id': session }))
      expect(other.status).toBe(404)
      expect(rig.upstream.calls).toHaveLength(2)
      const ended = await rig.call('dpb', rig.tokens.mac, { method: 'DELETE', headers: { 'mcp-session-id': session } })
      expect(ended.status).toBe(200)
      expect(rig.upstream.calls.at(-1)?.method).toBe('DELETE')
      const reused = await rig.call('dpb', rig.tokens.srv, post({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, { 'mcp-session-id': session }))
      expect(reused.status).toBe(200)
    })
  })

  eachStore('a session id the hub has not seen is forwarded and then bound to the caller', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const first = await rig.call('dpb', rig.tokens.mac, post({ jsonrpc: '2.0', id: 2, method: 'ping' }, { 'mcp-session-id': 'from-before-restart' }))
      expect(first.status).toBe(200)
      const stolen = await rig.call('dpb', rig.tokens.srv, post({ jsonrpc: '2.0', id: 3, method: 'ping' }, { 'mcp-session-id': 'from-before-restart' }))
      expect(stolen.status).toBe(404)
    })
  })

  eachStore('closing the client side aborts the upstream request', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const controller = new AbortController()
      const res = await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream' }, signal: controller.signal })
      const reader = res.body?.getReader()
      if (reader === undefined) throw new Error('no body')
      await readUntil(reader, 'first')
      controller.abort()
      await until(() => rig.upstream.aborted === 1)
      await until(() => rig.lines.some((line) => line.includes('mcp GET dpb mac 200')))
    })
  })

  eachStore('a body over 4 MiB is refused before it reaches the upstream', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const big = 'x'.repeat(TOOLKIT_BODY_MAX_BYTES + 1)
      const res = await rig.call('dpb', rig.tokens.mac, { method: 'POST', headers: { 'content-type': 'application/json' }, body: big })
      expect(res.status).toBe(413)
      expect(((await res.json()) as { jsonrpc: string }).jsonrpc).toBe('2.0')
      expect(rig.upstream.calls).toEqual([])
    })
  })

  eachStore('a machine cannot hold more than the allowed number of open streams', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const open = []
      for (let i = 0; i < TOOLKIT_STREAMS_PER_MACHINE; i++) {
        const res = await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream' } })
        expect(res.status).toBe(200)
        open.push(res)
      }
      const over = await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream' } })
      expect(over.status).toBe(503)
      expect(((await over.json()) as { error: { message: string } }).error.message).toContain('streams')
      const other = await rig.call('dpb', rig.tokens.srv, { headers: { accept: 'text/event-stream' } })
      expect(other.status).toBe(200)
      await other.body?.cancel()
      await open[0]?.body?.cancel()
      await until(async () => (await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream' } })).status === 200)
    })
  })

  eachStore('an oversized body takes a stream slot first and gives it back when refused', async (env) => {
    await withProxy(env, {}, async (rig) => {
      const big = 'x'.repeat(TOOLKIT_BODY_MAX_BYTES + 1)
      const oversized = { method: 'POST', headers: { 'content-type': 'application/json' }, body: big }
      for (let i = 0; i < TOOLKIT_STREAMS_PER_MACHINE + 4; i++) expect((await rig.call('dpb', rig.tokens.mac, oversized)).status).toBe(413)
      const open = []
      for (let i = 0; i < TOOLKIT_STREAMS_PER_MACHINE; i++) open.push(await rig.call('dpb', rig.tokens.mac, { headers: { accept: 'text/event-stream' } }))
      expect((await rig.call('dpb', rig.tokens.mac, oversized)).status).toBe(503)
      for (const res of open) await res.body?.cancel()
    })
  })

  eachStore('hub side failures are 503 with a JSON-RPC body and never 401', async (env) => {
    await withProxy(
      env,
      {
        entries: (url) => [
          remote({ upstreamUrl: `${url}/mcp` }),
          remote({ id: 'oauth', name: 'oauth', upstreamUrl: `${url}/mcp`, auth: 'oauth', headerNames: [] }),
        ],
      },
      async (rig) => {
        await rig.secrets.remove('dpb')
        for (const id of ['dpb', 'oauth']) {
          const res = await rig.call(id, rig.tokens.mac, post(initialize))
          expect(res.status).toBe(503)
          expect(await res.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 }, id: null })
        }
        expect(rig.upstream.calls).toEqual([])
      },
    )
  })

  eachStore('an unreachable upstream is a 503 and an upstream 401 or redirect becomes a 502 without a login challenge', async (env) => {
    const entries = (url: string) => [
      remote({ id: 'down', name: 'down', upstreamUrl: 'http://127.0.0.1:1/mcp', auth: 'none', headerNames: [] }),
      remote({ id: 'denied', name: 'denied', upstreamUrl: `${url}/unauthorized`, auth: 'none', headerNames: [] }),
      remote({ id: 'moved', name: 'moved', upstreamUrl: `${url}/redirect`, auth: 'none', headerNames: [] }),
    ]
    await withProxy(env, { entries }, async (rig) => {
      expect((await rig.call('down', rig.tokens.mac, post(initialize))).status).toBe(503)
      const denied = await rig.call('denied', rig.tokens.mac, post(initialize))
      expect(denied.status).toBe(502)
      expect(denied.headers.get('www-authenticate')).toBeNull()
      expect((await rig.call('moved', rig.tokens.mac, post(initialize))).status).toBe(502)
    })
  })

  eachStore('the upstream must be https unless the test switch allows loopback http', async (env) => {
    await withProxy(env, { proxy: { allowLoopbackHttp: false } }, async (rig) => {
      expect((await rig.call('dpb', rig.tokens.mac, post(initialize))).status).toBe(503)
      expect(rig.upstream.calls).toEqual([])
    })
  })

  eachStore('discovery paths under the agent path are 404 even without a token', async (env) => {
    await withProxy(env, {}, async (rig) => {
      for (const path of [
        '/agent/.well-known/oauth-protected-resource',
        '/agent/mcp/dpb/.well-known/oauth-authorization-server',
        '/agent/.well-known/oauth-protected-resource/agent/mcp/dpb',
      ]) {
        const res = await fetch(`${rig.hub.base}${path}`)
        expect(res.status).toBe(404)
      }
    })
  })

  eachStore('the log holds only method, server, machine, status and duration', async (env) => {
    await withProxy(env, {}, async (rig) => {
      await rig.call('dpb', rig.tokens.mac, post(initialize, { cookie: 'secret-cookie' }))
      await rig.call('dpb', 'wrong-token', post(initialize))
      expect(rig.lines).toHaveLength(2)
      expect(rig.lines[0]).toMatch(/^mcp POST dpb mac 200 \d+ms$/)
      expect(rig.lines[1]).toMatch(/^mcp POST dpb - 401 \d+ms$/)
      const everything = [...rig.lines, ...rig.hub.logged, ...rig.hub.errors.map(String)].join('\n')
      for (const secret of ['upstream-secret', 'secret-cookie', rig.tokens.mac ?? '', 'wrong-token']) expect(everything).not.toContain(secret)
    })
  })
})
