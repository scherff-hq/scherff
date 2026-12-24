import type { ChatPanel, IntentResult, Message } from '@scherff/sdk'
import { createChatPlugin, createConnectionSecrets, createModelRelay, saveConnections } from '../../src/index'
import type { StoredConnection } from '../../src/index'
import { hostRig } from '../plugins/support'
import type { HostRig } from '../plugins/support'
import { until } from '../support/helpers'
import { manualClock } from '../support/manual-clock'
import type { StoreEnv } from '../support/stores'

export const KEY = 'sk-ant-test-0000000000000000'
export const WORK: StoredConnection = { id: 'abcd1234', kind: 'anthropic', label: 'Work', off: ['mac'] }
export const LOCAL: StoredConnection = { id: 'ef012345', kind: 'openai', label: 'Local', off: [], baseUrl: 'https://api.example.com/v1', context: 1000 }

const encoder = new TextEncoder()

export class Turn {
  aborted = false
  private controller: ReadableStreamDefaultController<Uint8Array> | undefined
  private answer: (response: Response) => void = () => undefined
  private opened = false
  readonly response: Promise<Response>

  constructor(
    readonly url: string,
    readonly headers: Record<string, string>,
    readonly body: Record<string, unknown>,
    signal: AbortSignal | undefined,
  ) {
    this.response = new Promise<Response>((resolve, reject) => {
      this.answer = resolve
      signal?.addEventListener('abort', () => {
        this.aborted = true
        reject(new Error('aborted'))
      })
    })
  }

  get messages(): unknown {
    return this.body.messages
  }

  private open(): ReadableStreamDefaultController<Uint8Array> {
    if (!this.opened) {
      this.opened = true
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          this.controller = controller
        },
        cancel: () => {
          this.aborted = true
        },
      })
      this.answer(new Response(body, { headers: { 'content-type': 'text/event-stream' } }))
    }
    if (this.controller === undefined) throw new Error('the stream is not open')
    return this.controller
  }

  event(type: string, data: Record<string, unknown> = {}): void {
    this.open().enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`))
  }

  say(text: string, index = 0): void {
    this.event('content_block_delta', { index, delta: { type: 'text_delta', text } })
  }

  end(stop = 'end_turn'): void {
    this.event('message_delta', { delta: { stop_reason: stop } })
    this.event('message_stop')
    this.open().close()
  }

  reply(text: string): void {
    this.say(text)
    this.end()
  }

  refuse(status: number, type: string, message: string): void {
    this.answer(Response.json({ type: 'error', error: { type, message } }, { status }))
  }

  raw(response: Response): void {
    this.answer(response)
  }
}

function fakeModels() {
  const turns: Turn[] = []
  const listed: { url: string; headers: Record<string, string> }[] = []
  const listing = { data: [{ id: 'm' }], models: [{ name: 'models/gemini-m', supportedGenerationMethods: ['generateContent'] }] }
  const lists = { answer: (url: string): Response => Response.json(url.includes('example') ? { data: [{ id: 'small' }] } : listing) }
  let taken = 0
  const fetch = ((url: string, init: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init.headers))
    if (init.method !== 'POST') {
      listed.push({ url, headers })
      return Promise.resolve(lists.answer(url))
    }
    const body = JSON.parse(new TextDecoder().decode(init.body as Uint8Array)) as Record<string, unknown>
    const turn = new Turn(url, headers, body, init.signal ?? undefined)
    turns.push(turn)
    return turn.response
  }) as unknown as typeof globalThis.fetch
  const next = async (): Promise<Turn> => {
    await until(() => turns.length > taken)
    taken += 1
    const turn = turns[taken - 1]
    if (turn === undefined) throw new Error('no request')
    return turn
  }
  return { fetch, turns, listed, lists, next }
}

export async function chatRig(env: StoreEnv, connections: StoredConnection[] = [WORK, LOCAL]) {
  const r: HostRig = await hostRig(env, 500, 300)
  const secrets = createConnectionSecrets(env.home)
  await saveConnections(r.store.settings, connections)
  for (const c of connections) await secrets.replace(c.id, { headers: { 'x-api-key': KEY }, env: {} })
  const models = fakeModels()
  const lines: string[] = []
  const relay = createModelRelay({
    settings: r.store.settings,
    tokens: r.store.toolkitTokens,
    secrets,
    log: (line) => lines.push(line),
    fetch: models.fetch,
  })
  const clock = manualClock()
  const build = () =>
    createChatPlugin({
      store: r.store,
      records: r.records,
      ask: relay.ask,
      fetch: models.fetch,
      secrets,
      dashboard: r.control.dashboard,
      connections: r.control.connections,
      clock,
      locale: 'en',
      log: (scope) => (e) => lines.push(`${scope} ${String(e)}`),
    })
  let chat = build()
  r.control.dashboard.setChat({ panel: () => chat.panel() })
  await r.host.start([], [chat])

  const panel = async (): Promise<ChatPanel> => {
    const state = await r.control.dashboard.state()
    if (state.chat === undefined) throw new Error('no chat panel')
    return state.chat
  }
  const messages = (conversationId: string): Promise<Message[]> => r.store.messages.page(conversationId, { limit: 100 })
  const answers = async (conversationId: string): Promise<Message[]> => (await messages(conversationId)).filter((m) => m.author.kind === 'plugin')
  const textOf = (message: Message | undefined): string[] => (message?.blocks ?? []).flatMap((b) => (b.type === 'markdown' ? [b.text] : []))
  const perform = (kind: string, payload: unknown): Promise<IntentResult> => r.perform('chat', kind, payload)
  return {
    ...r,
    models,
    lines,
    clock,
    panel,
    messages,
    answers,
    textOf,
    act: perform,
    async start(connection: StoredConnection = WORK, model = 'm', name?: string): Promise<string> {
      const result = await perform('start', { connectionId: connection.id, model, ...(name === undefined ? {} : { name }) })
      if (!result.ok || result.conversationId === undefined) throw new Error(`no chat: ${JSON.stringify(result)}`)
      return result.conversationId
    },
    async say(conversationId: string, text: string): Promise<void> {
      const result = await r.intent({ type: 'userMessage', conversationId, text })
      if (!result.ok) throw new Error(result.code)
    },
    async send(conversationId: string, name: string, bytes: Uint8Array<ArrayBuffer>, caption?: string): Promise<void> {
      const result = await r.intent({ type: 'uploadFile', conversationId, name, bytes, image: false, ...(caption === undefined ? {} : { caption }) })
      if (!result.ok) throw new Error(result.code)
    },
    async idle(conversationId: string): Promise<void> {
      await until(async () => (await panel()).conversations.find((c) => c.conversationId === conversationId)?.answering !== true)
    },
    async restart(): Promise<void> {
      await r.host.stop()
      chat = build()
      await r.host.start([], [chat])
    },
    async done(): Promise<void> {
      await r.host.stop()
      await r.control.settled()
    },
  }
}

export type ChatRig = Awaited<ReturnType<typeof chatRig>>
