export interface BotCall {
  method: string
  params: Record<string, unknown>
  files: { field: string; name: string; bytes: Uint8Array }[]
}

interface Failure {
  status: number
  description: string
  retryAfter?: number
}

interface Success {
  result: unknown
}

type Reply = Success | Failure | 'hang'

export interface FakeBot {
  url: string
  token: string
  calls: BotCall[]
  of(method: string): BotCall[]
  script(method: string, ...replies: Reply[]): void
  push(...updates: Record<string, unknown>[]): void
  file(path: string, bytes: Uint8Array): void
  stop(): Promise<void>
}

export const FAKE_TOKEN = '123456789:AAFakeFakeFakeFakeFakeFakeFakeFakeFake'

const HOLD_MS = 20

function isFailure(reply: Reply): reply is Failure {
  return typeof reply === 'object' && 'status' in reply
}

function failureBody(failure: Failure): unknown {
  return {
    ok: false,
    error_code: failure.status,
    description: failure.description,
    ...(failure.retryAfter === undefined ? {} : { parameters: { retry_after: failure.retryAfter } }),
  }
}

async function readFile(field: string, entry: unknown): Promise<BotCall['files'][number]> {
  if (!(entry instanceof Blob)) throw new Error('not a file')
  const name: unknown = Reflect.get(entry, 'name')
  return { field, name: typeof name === 'string' ? name : '', bytes: await new Response(entry).bytes() }
}

async function readCall(request: Request, method: string): Promise<BotCall> {
  const files: BotCall['files'] = []
  const params: Record<string, unknown> = {}
  const type = request.headers.get('content-type') ?? ''
  if (type.startsWith('multipart/form-data')) {
    const form = await request.formData()
    for (const [field, value] of form.entries()) {
      if (typeof value === 'string') params[field] = value
      else files.push(await readFile(field, value))
    }
  } else {
    const text = await request.text()
    if (text.length > 0) Object.assign(params, JSON.parse(text) as Record<string, unknown>)
  }
  return { method, params, files }
}

export function fakeBot(token = FAKE_TOKEN): FakeBot {
  const calls: BotCall[] = []
  const scripts = new Map<string, Reply[]>()
  const updates: Record<string, unknown>[] = []
  const downloads = new Map<string, Uint8Array>()
  let nextMessage = 1000
  let nextTopic = 500
  let nextUpdate = 100

  const defaultResult = (call: BotCall): unknown => {
    if (call.method === 'sendMessage' || call.method === 'sendDocument' || call.method === 'sendPhoto') return { message_id: ++nextMessage }
    if (call.method === 'createForumTopic') return { message_thread_id: ++nextTopic, name: call.params.name }
    if (call.method === 'getFile') {
      const id = String(call.params.file_id)
      return { file_id: id, file_unique_id: `u-${id}`, file_size: downloads.get(`docs/${id}`)?.length, file_path: `docs/${id}` }
    }
    return true
  }

  const poll = async (call: BotCall): Promise<unknown> => {
    const offset = typeof call.params.offset === 'number' ? call.params.offset : 0
    for (let index = updates.length - 1; index >= 0; index -= 1) {
      if (Number(updates[index]?.update_id) < offset) updates.splice(index, 1)
    }
    const deadline = Date.now() + HOLD_MS
    while (updates.length === 0 && Date.now() < deadline) await Bun.sleep(5)
    return updates.slice()
  }

  const answer = async (call: BotCall): Promise<Response> => {
    const queue = scripts.get(call.method)
    const reply = queue?.shift()
    if (reply === 'hang') return new Promise<Response>(() => undefined)
    if (reply !== undefined && isFailure(reply)) return Response.json(failureBody(reply), { status: reply.status })
    if (reply !== undefined) return Response.json({ ok: true, result: reply.result })
    const result = call.method === 'getUpdates' ? await poll(call) : defaultResult(call)
    return Response.json({ ok: true, result })
  }

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const path = new URL(request.url).pathname
      const fileMatch = /^\/file\/bot([^/]+)\/(.+)$/.exec(path)
      if (fileMatch !== null) {
        const bytes = downloads.get(decodeURIComponent(fileMatch[2] ?? ''))
        if (fileMatch[1] !== token || bytes === undefined) return new Response('not found', { status: 404 })
        return new Response(bytes.slice())
      }
      const match = /^\/bot([^/]+)\/(\w+)$/.exec(path)
      if (match === null) return new Response('not found', { status: 404 })
      if (match[1] !== token) return Response.json({ ok: false, error_code: 401, description: 'Unauthorized' }, { status: 401 })
      const call = await readCall(request, match[2] ?? '')
      calls.push(call)
      return answer(call)
    },
  })

  return {
    url: `http://127.0.0.1:${String(server.port)}`,
    token,
    calls,
    of: (method) => calls.filter((call) => call.method === method),
    script(method, ...replies) {
      scripts.set(method, [...(scripts.get(method) ?? []), ...replies])
    },
    push(...incoming) {
      for (const update of incoming) updates.push({ update_id: ++nextUpdate, ...update })
    },
    file(path, bytes) {
      downloads.set(path, bytes)
    },
    async stop() {
      await server.stop(true)
    },
  }
}

export async function waitFor(check: () => boolean | Promise<boolean>, label: string, limitMs = 4000): Promise<void> {
  const deadline = Date.now() + limitMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await Bun.sleep(5)
  }
}
