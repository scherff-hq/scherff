interface FakeMcpOptions {
  key?: string
  pages?: string[][] | undefined
  status?: number
  page?: boolean
  hang?: boolean
}

export interface FakeMcp {
  url: string
  methods: string[]
  stop(): void
}

interface RpcMessage {
  id?: number
  method: string
  params?: { cursor?: string; protocolVersion?: string }
}

function resultOf(message: RpcMessage, pages: string[][] | undefined): unknown {
  if (message.method === 'initialize') {
    const capabilities = pages === undefined ? {} : { tools: {} }
    return { protocolVersion: message.params?.protocolVersion, capabilities, serverInfo: { name: 'fake', version: '1' } }
  }
  const at = Number(message.params?.cursor ?? 0)
  const tools = (pages?.[at] ?? []).map((name) => ({ name, inputSchema: { type: 'object' } }))
  return { tools, ...(at + 1 < (pages?.length ?? 0) ? { nextCursor: String(at + 1) } : {}) }
}

export function fakeMcp(options: FakeMcpOptions = {}): FakeMcp {
  const pages = 'pages' in options ? options.pages : [['only']]
  const methods: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(req) {
      methods.push(req.method)
      if (options.hang === true) return new Promise<Response>(() => undefined)
      if (options.status !== undefined) return new Response('no', { status: options.status, headers: { location: 'https://elsewhere.invalid/' } })
      if (options.page === true) return new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
      if (options.key !== undefined && req.headers.get('authorization') !== options.key) return new Response('no', { status: 401 })
      if (req.method === 'GET') return new Response(null, { status: 405 })
      if (req.method === 'DELETE') return new Response(null, { status: 200 })
      const message = (await req.json()) as RpcMessage
      if (message.id === undefined) return new Response(null, { status: 202 })
      return Response.json({ jsonrpc: '2.0', id: message.id, result: resultOf(message, pages) }, { headers: { 'mcp-session-id': 's1' } })
    },
  })
  return {
    url: `http://127.0.0.1:${String(server.port)}/mcp`,
    methods,
    stop: () => {
      void server.stop(true)
    },
  }
}
