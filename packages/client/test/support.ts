import type { Conversation, Message } from '@scherff/sdk/browser'
import type { Boot } from '../src/api/schemas'
import type { SocketFactory, SocketHandlers } from '../src/socket'

export const ORIGIN = 'https://panel.test'

export function ulid(n: number): string {
  return `01H${String(n).padStart(23, '0')}`
}

export function conversation(n: number, extra: Partial<Conversation> = {}): Conversation {
  return { id: ulid(n), kind: 'session', title: `Conversation ${String(n)}`, status: 'open', createdAt: 1, updatedAt: 1, ...extra }
}

export function message(n: number, conversationId: string, extra: Partial<Message> = {}): Message {
  return {
    id: ulid(n),
    conversationId,
    author: { kind: 'session' },
    blocks: [{ type: 'markdown', text: `Message ${String(n)}` }],
    actions: [],
    notify: false,
    createdAt: n,
    ...extra,
  }
}

export function bootPayload(extra: Partial<Boot> = {}): Boot {
  return {
    locale: 'en',
    user: {},
    conversations: [],
    readState: [],
    dashboard: { mode: 'normal', mirror: 'off', sessions: [], machines: [], quota: {} },
    prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [] },
    folders: [],
    placements: [],
    notifications: [],
    lastMessages: [],
    seq: 0,
    quotaWaitMs: 60_000,
    ...extra,
  } as Boot
}

interface Call {
  method: string
  path: string
  body: unknown
}

type Handler = (call: Call) => { status?: number; body: unknown }

export interface FakeApi {
  fetch: typeof fetch
  calls: Call[]
  on(method: string, path: string, handler: Handler): void
  hold(method: string, path: string): { release(): void }
}

export function fakeApi(base = '/app/'): FakeApi {
  const handlers = new Map<string, Handler>()
  const calls: Call[] = []
  const holds = new Map<string, Promise<void>>()
  const fake = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, ORIGIN)
    const method = init?.method ?? 'GET'
    const root = url.pathname.startsWith(`${base}api/`) ? `${base}api/` : base
    const path = url.pathname.slice(root.length) + url.search
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
    const call = { method, path, body }
    calls.push(call)
    const answer = (): Response => {
      const handler = handlers.get(`${method} ${path}`)
      if (handler === undefined) return Response.json({ code: 'bad_request' }, { status: 404 })
      const result = handler(call)
      return Response.json(result.body, { status: result.status ?? 200 })
    }
    const gate = holds.get(`${method} ${path}`)
    return gate === undefined ? Promise.resolve(answer()) : gate.then(answer)
  }
  return {
    fetch: fake as typeof fetch,
    calls,
    on: (method, path, handler) => handlers.set(`${method} ${path}`, handler),
    hold: (method, path) => {
      let release = (): void => undefined
      holds.set(
        `${method} ${path}`,
        new Promise<void>((resolve) => {
          release = resolve
        }),
      )
      return {
        release: () => {
          holds.delete(`${method} ${path}`)
          release()
        },
      }
    },
  }
}

class FakeSocket {
  closed = false
  constructor(
    readonly url: string,
    readonly handlers: SocketHandlers,
  ) {}
  open(): void {
    this.handlers.open()
  }
  send(frame: unknown): void {
    this.handlers.message(JSON.stringify(frame))
  }
  drop(code = 1006): void {
    this.handlers.close(code)
  }
  close(): void {
    this.closed = true
  }
}

export interface FakeSockets {
  factory: SocketFactory
  opened: FakeSocket[]
}

export function fakeSockets(): FakeSockets {
  const opened: FakeSocket[] = []
  return {
    opened,
    factory: (url, handlers) => {
      const socket = new FakeSocket(url, handlers)
      opened.push(socket)
      return socket
    },
  }
}

export interface ManualTimers {
  schedule: (run: () => void, ms: number) => () => void
  delays: number[]
  fire(): void
}

export function manualTimers(): ManualTimers {
  const pending: { run: () => void; ms: number; live: boolean }[] = []
  const delays: number[] = []
  return {
    delays,
    schedule: (run, ms) => {
      const entry = { run, ms, live: true }
      pending.push(entry)
      delays.push(ms)
      return () => {
        entry.live = false
      }
    },
    fire: () => {
      const next = pending.shift()
      if (next?.live === true) next.run()
    },
  }
}

export async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

export async function flush(): Promise<void> {
  for (let round = 0; round < 6; round += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}
