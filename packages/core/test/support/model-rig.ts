import type { Server } from 'bun'
import { randomBytes } from 'node:crypto'
import { createConnectionSecrets, createModelProxy, hashToken, saveConnections } from '../../src/index'
import type { ModelProxyDeps, StoredConnection } from '../../src/index'
import { withHub } from './ws'
import type { StoreEnv } from './stores'

export const KEY = 'sk-ant-test-0000000000000000'
export const ID = 'abcd1234'
export const PROMPT = 'tell me a secret prompt text'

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

export function fakeUpstream(): Upstream {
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

export interface Rig {
  base: string
  upstream: Upstream
  lines: string[]
  tokens: Record<string, string>
  call(token: string | undefined, path: string, init?: RequestInit, id?: string): Promise<Response>
}

export const message = (over: RequestInit = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'anthropic-beta': 'x-beta' },
  body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: PROMPT }] }),
  ...over,
})

export interface Setup {
  off?: string[]
  proxy?: Partial<ModelProxyDeps>
  kind?: StoredConnection['kind']
  baseUrl?: (upstream: string) => string
  key?: string | null
  wire?: StoredConnection['wire']
}

const credentialHeader = (kind: StoredConnection['kind'], token: string): Record<string, string> =>
  kind === 'gemini' ? { 'x-goog-api-key': token } : kind === 'openai' ? { authorization: `Bearer ${token}` } : { 'x-api-key': token }

export async function withModel(env: StoreEnv, setup: Setup, fn: (rig: Rig) => Promise<void>): Promise<void> {
  const upstream = fakeUpstream()
  const store = await env.open()
  const secrets = createConnectionSecrets(env.home)
  const lines: string[] = []
  const kind = setup.kind ?? 'anthropic'
  const baseUrl = setup.baseUrl?.(upstream.url)
  const list: StoredConnection[] = [
    {
      id: ID,
      kind,
      label: 'Work',
      off: setup.off ?? [],
      ...(baseUrl === undefined ? {} : { baseUrl }),
      ...(setup.wire === undefined ? {} : { wire: setup.wire }),
    },
  ]
  await saveConnections(store.settings, list)
  if (setup.key !== null) await secrets.replace(ID, { headers: { 'x-api-key': setup.key ?? KEY }, env: {} })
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
              headers: { ...(token === undefined ? {} : credentialHeader(kind, token)), ...(init.headers as Record<string, string> | undefined) },
            }),
        })
      },
    )
  } finally {
    upstream.stop()
    await store.close()
  }
}
