import type { Server } from 'bun'
import { randomBytes } from 'node:crypto'
import type { ToolkitRemote } from '@scherff/protocol'
import { createMcpProxy, createToolkitSecrets, hashToken, saveToolkit } from '../../src/index'
import type { McpProxyDeps, ToolkitSecrets } from '../../src/index'
import type { StoreEnv } from '../support/stores'
import { withHub } from '../support/ws'
import type { Hub } from '../support/ws'

interface UpstreamCall {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}

interface FakeUpstream {
  url: string
  calls: UpstreamCall[]
  aborted: number
  release(): void
  stop(): void
}

const SSE = { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }

function sseResponse(req: Request, upstream: FakeUpstream, gate: Promise<void>): Response {
  const encoder = new TextEncoder()
  const delay = Number(new URL(req.url).searchParams.get('delay') ?? 0)
  const last = req.headers.get('last-event-id')
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      req.signal.addEventListener('abort', () => {
        upstream.aborted += 1
      })
      controller.enqueue(encoder.encode(`id: 1\ndata: first${last === null ? '' : ` after ${last}`}\n\n`))
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      else await gate
      if (!req.signal.aborted) controller.enqueue(encoder.encode('id: 2\ndata: second\n\n'))
      controller.close()
    },
  })
  return new Response(stream, { headers: SSE })
}

function fakeUpstream(): FakeUpstream {
  const calls: UpstreamCall[] = []
  let open = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const upstream: FakeUpstream = {
    url: '',
    calls,
    aborted: 0,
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
      calls.push({ method: req.method, path: url.pathname, headers: Object.fromEntries(req.headers), body: await req.clone().text() })
      if (url.pathname === '/unauthorized') return new Response('no', { status: 401, headers: { 'www-authenticate': 'Bearer resource_metadata="x"' } })
      if (url.pathname === '/redirect') return new Response(null, { status: 302, headers: { location: 'https://elsewhere.invalid/' } })
      if (url.pathname === '/closed') return new Response(null, { status: 405, headers: { allow: 'POST' } })
      if (req.method === 'GET') return sseResponse(req, upstream, gate)
      if (req.method === 'DELETE') return new Response(null, { status: 200 })
      const message = JSON.parse(calls.at(-1)?.body ?? '{}') as { method?: string; id?: number }
      const headers: Record<string, string> = { 'set-cookie': 'a=b', 'www-authenticate': 'Basic', 'x-upstream': 'yes' }
      if (message.method === 'initialize') headers['mcp-session-id'] = `up-${randomBytes(4).toString('hex')}`
      return Response.json({ jsonrpc: '2.0', id: message.id ?? null, result: { ok: true } }, { headers })
    },
  })
  upstream.url = `http://127.0.0.1:${String(server.port)}`
  return upstream
}

export interface ProxyRig {
  hub: Hub
  upstream: FakeUpstream
  secrets: ToolkitSecrets
  lines: string[]
  tokens: Record<string, string>
  call(id: string, token: string | undefined, init?: RequestInit): Promise<Response>
}

export const remote = (over: Partial<ToolkitRemote> = {}): ToolkitRemote => ({
  id: 'dpb',
  name: 'dpb',
  kind: 'remote',
  upstreamUrl: '',
  auth: 'header',
  headerNames: ['Authorization'],
  ...over,
})

export async function withProxy(
  env: StoreEnv,
  setup: { entries?: (upstreamUrl: string) => ToolkitRemote[]; machines?: string[]; proxy?: Partial<McpProxyDeps> },
  fn: (rig: ProxyRig) => Promise<void>,
): Promise<void> {
  const upstream = fakeUpstream()
  const store = await env.open()
  const secrets = createToolkitSecrets(env.home)
  const lines: string[] = []
  const entries = (setup.entries ?? ((url) => [remote({ upstreamUrl: `${url}/mcp` })]))(upstream.url)
  await saveToolkit(store.settings, entries)
  await secrets.set('dpb', 'header', 'Authorization', 'Bearer upstream-secret')
  const tokens: Record<string, string> = {}
  try {
    await withHub(
      env,
      {
        mcp: createMcpProxy({
          settings: store.settings,
          tokens: store.toolkitTokens,
          secrets,
          log: (line) => lines.push(line),
          allowLoopbackHttp: true,
          ...setup.proxy,
        }),
      },
      async (hub) => {
        for (const machine of setup.machines ?? ['mac', 'srv']) {
          tokens[machine] = randomBytes(16).toString('hex')
          await store.toolkitTokens.set(machine, hashToken(tokens[machine] ?? ''), env.clock.now())
        }
        await fn({
          hub,
          upstream,
          secrets,
          lines,
          tokens,
          call: (id, token, init = {}) =>
            fetch(`${hub.base}/agent/mcp/${id}`, {
              ...init,
              headers: { ...(token === undefined ? {} : { authorization: `Bearer ${token}` }), ...(init.headers as Record<string, string> | undefined) },
            }),
        })
      },
    )
  } finally {
    upstream.stop()
  }
}
