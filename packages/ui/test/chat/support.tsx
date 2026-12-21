import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import { applyEvent, select, setUiLocale } from '@scherff/client'
import type { Boot } from '@scherff/client'
import type { UiHost } from '../../src/host'
import type { Session } from '../../src/session'
import type { Message } from '@scherff/sdk/browser'
import { ControlProvider } from '../../src/control/context'
import { SessionSheet } from '../../src/control/SessionSheet'
import { ChatScreen } from '../../src/screens'
import { SharePicker } from '../../src/write/SharePicker'
import { InsetsOverrideContext } from '../../src/ui/safe'
import type { Insets } from '../../src/ui/safe'
import { renderUi } from '../render'
import { conversation, message, sessionWrap, ulid } from '../support'

export { act, conversation, message, ulid }

export async function flush(): Promise<void> {
  for (let round = 0; round < 6; round += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
}

export interface RigOptions {
  history?: Record<number, Message[]>
  locale?: 'en' | 'tr'
  unread?: Record<number, number>
  width?: number
  fontScale?: number
  host?: Partial<UiHost>
  storage?: Session['storage']
  dashboard?: Boot['dashboard']
  insets?: Insets
}

export const CONV = 1

interface FiberNode {
  memoizedProps?: Record<string, unknown>
  return?: FiberNode | null
}

export function listProp(node: Element, name: string): unknown {
  const key = Object.keys(node).find((candidate) => candidate.startsWith('__reactFiber$'))
  let fiber: FiberNode | null | undefined = key === undefined ? undefined : (node as unknown as Record<string, FiberNode>)[key]
  while (fiber !== undefined && fiber !== null) {
    const found = fiber.memoizedProps?.[name]
    if (found !== undefined && fiber.memoizedProps?.data !== undefined) return found
    fiber = fiber.return
  }
  throw new Error(`no list prop ${name}`)
}

const isSnapshot = (call: { method: string; path: string; body?: unknown }): boolean =>
  call.method === 'POST' &&
  call.path === 'intent' &&
  (call.body as { action?: { type?: string; quiet?: boolean } }).action?.type === 'session.subagents' &&
  (call.body as { action: { quiet?: boolean } }).action.quiet === true

export function chatRig(options: RigOptions = {}) {
  const locale = options.locale ?? 'en'
  setUiLocale(locale)
  const history = new Map<string, Message[]>()
  for (const [n, list] of Object.entries(options.history ?? {})) history.set(ulid(Number(n)), list)
  const toasts: string[] = []
  const away = { value: false }
  const result = { value: { ok: true } as unknown, status: 200 }
  const uploads: FormData[] = []
  const stage = { refuse: undefined as string | undefined }
  const voice = { value: undefined as unknown, status: 200, wait: undefined as Promise<void> | undefined }
  const gate: { wait: Promise<void> | undefined } = { wait: undefined }
  const wrap = sessionWrap(
    <ControlProvider>
      <ChatScreen />
      <SessionSheet />
      <SharePicker />
    </ControlProvider>,
    {
      ...(options.host === undefined ? {} : { host: options.host }),
      ...(options.storage === undefined ? {} : { storage: options.storage }),
      wrapFetch: (inner) =>
        ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          if (voice.value !== undefined && (input instanceof Request ? input.url : input.toString()).endsWith('voice/transcribe'))
            return (voice.wait ?? Promise.resolve()).then(() => Response.json(voice.value, { status: voice.status }))
          if (init?.body instanceof FormData) {
            uploads.push(init.body)
            const file = init.body.get('file') as File
            const ref = { fileId: ulid(700 + uploads.length), name: file.name, size: file.size, mime: file.type }
            const answer = (): Response =>
              stage.refuse === file.name
                ? Response.json({ code: 'file_too_large', params: { max: 5 } }, { status: 413 })
                : Response.json({ file: ref }, { status: result.status })
            return gate.wait === undefined ? Promise.resolve(answer()) : gate.wait.then(answer)
          }
          return inner(input, init)
        }) as typeof fetch,
      boot: {
        ...(options.dashboard === undefined ? {} : { dashboard: options.dashboard }),
        locale,
        conversations: [conversation(1), conversation(2)],
        readState: Object.entries(options.unread ?? {}).map(([n, unread]) => ({ conversationId: ulid(Number(n)), unread })),
      },
      toast: (text) => void toasts.push(String(text)),
      away: () => away.value,
      setup: (fake) => {
        for (const id of [ulid(1), ulid(2)]) fake.on('GET', `messages?conversation=${id}`, () => ({ body: { messages: history.get(id) ?? [] } }))
        fake.on('POST', 'intent', () => ({ status: result.status, body: result.value }))
      },
    },
  )
  const view = renderUi(
    options.insets === undefined ? wrap.element : <InsetsOverrideContext.Provider value={options.insets}>{wrap.element}</InsetsOverrideContext.Provider>,
    { width: options.width ?? 1280, ...(options.fontScale === undefined ? {} : { fontScale: options.fontScale }) },
  )
  const geometry = { content: 3000, viewport: 600 }
  const rig = {
    ...wrap,
    view,
    history,
    toasts,
    away,
    result,
    uploads,
    stage,
    voice,
    holdUploads: () => {
      let release = (): void => undefined
      gate.wait = new Promise<void>((resolve) => {
        release = resolve
      })
      return {
        release: () => {
          gate.wait = undefined
          release()
        },
      }
    },
    geometry,
    ids: (): string[] =>
      view
        .queryAllByTestId('message')
        .map((node) => node.getAttribute('data-id') ?? '')
        .reverse(),
    texts: (): string[] =>
      view
        .queryAllByTestId('message')
        .map((node) => node.textContent)
        .reverse(),
    scroller: (): HTMLElement => {
      const node = view.getByTestId('scroller')
      Object.defineProperty(node, 'scrollHeight', { configurable: true, get: () => geometry.content })
      Object.defineProperty(node, 'clientHeight', { configurable: true, get: () => geometry.viewport })
      return node
    },
    scrollTo(offset: number): void {
      const node = rig.scroller()
      Object.defineProperty(node, 'scrollTop', { configurable: true, writable: true, value: offset })
      act(() => {
        fireEvent.scroll(node)
      })
    },
    async open(n: number): Promise<void> {
      act(() => {
        select(wrap.state, ulid(n))
      })
      await flush()
    },
    receive(next: Message): void {
      act(() => {
        applyEvent(wrap.state, { type: 'message.created', seq: wrap.state.seq + 1, at: 1, message: next })
      })
    },
    send(text: string, replyTo?: string): void {
      act(() => {
        wrap.session.outbox.send(ulid(CONV), text, replyTo)
      })
    },
    rowCount: (): number => (listProp(rig.view.getByTestId('scroller'), 'data') as unknown[]).length,
    endReached(): void {
      act(() => {
        ;(listProp(rig.view.getByTestId('scroller'), 'onEndReached') as () => void)()
      })
    },
    intents: () => wrap.fake.calls.filter((call) => call.method === 'POST' && call.path === 'intent' && !isSnapshot(call)),
    snapshots: () => wrap.fake.calls.filter(isSnapshot),
    marks: () => wrap.fake.calls.filter((call) => call.method === 'POST' && call.path.startsWith('read')),
  }
  return rig
}

export function conversationMessages(count: number, conversationId = ulid(CONV), extra: (n: number) => Partial<Message> = () => ({})): Message[] {
  return Array.from({ length: count }, (_, at) => message(at + 1, conversationId, extra(at + 1)))
}
