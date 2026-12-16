import type { Screen, ScreenFactory, ScreenSize } from './screen'

export type ToPage =
  | { type: 'init'; cols: number; rows: number }
  | { type: 'write'; data: string }
  | { type: 'reset' }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'fit'; width: number; height?: number }
  | { type: 'reflow'; width: number; height: number }
  | { type: 'focus' }
  | { type: 'scrollEnd' }
  | { type: 'exit' }
  | { type: 'dispose' }

export type FromPage = { type: 'ready' } | { type: 'data'; data: string } | { type: 'mode'; applicationCursor: boolean }

export function encode(message: ToPage | FromPage): string {
  return JSON.stringify(message)
}

function parse(raw: unknown): { type: string } | undefined {
  if (typeof raw !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && 'type' in parsed && typeof parsed.type === 'string') return parsed as { type: string }
  } catch {
    return undefined
  }
  return undefined
}

export function decodeToPage(raw: unknown): ToPage | undefined {
  return parse(raw) as ToPage | undefined
}

export function decodeFromPage(raw: unknown): FromPage | undefined {
  return parse(raw) as FromPage | undefined
}

export interface PageController {
  receive(message: ToPage): void
}

export function pagePort(post: (message: FromPage) => void, factory: ScreenFactory, scrollEnd: () => void): PageController {
  let screen: Screen | undefined
  let mode = false
  let pending: ToPage[] | undefined
  const announce = (): void => {
    const next = screen?.applicationCursor() ?? false
    if (next === mode) return
    mode = next
    post({ type: 'mode', applicationCursor: next })
  }
  const apply = (target: Screen, message: ToPage): void => {
    if (message.type === 'write') target.write(message.data, announce)
    else if (message.type === 'reset') target.reset()
    else if (message.type === 'resize') target.resize(message.cols, message.rows)
    else if (message.type === 'fit') target.fit(message.width, message.height)
    else if (message.type === 'reflow') target.reflow(message.width, message.height)
    else if (message.type === 'focus') target.focus()
    else if (message.type === 'exit') target.freeze()
    else if (message.type === 'dispose') target.dispose()
    else if (message.type === 'scrollEnd') scrollEnd()
  }
  post({ type: 'ready' })
  return {
    receive(message) {
      if (message.type === 'init') {
        pending = []
        void factory({ cols: message.cols, rows: message.rows }).then((created) => {
          screen = created
          created.onData((data) => {
            post({ type: 'data', data })
          })
          announce()
          const queued = pending ?? []
          pending = undefined
          for (const next of queued) apply(created, next)
        })
        return
      }
      if (message.type === 'scrollEnd') scrollEnd()
      if (pending !== undefined) pending.push(message)
      else if (screen !== undefined) apply(screen, message)
    },
  }
}

export interface ProxyLink {
  post(message: ToPage): void
  ready: Promise<void>
  listen(listener: (message: FromPage) => void): void
}

export async function proxyScreen(link: ProxyLink, size: ScreenSize): Promise<Screen> {
  await link.ready
  let mode = false
  let listener: ((data: string) => void) | undefined
  link.listen((message) => {
    if (message.type === 'mode') mode = message.applicationCursor
    else if (message.type === 'data') listener?.(message.data)
  })
  link.post({ type: 'init', cols: size.cols, rows: size.rows })
  return {
    write: (data) => {
      link.post({ type: 'write', data })
    },
    reset: () => {
      link.post({ type: 'reset' })
    },
    resize: (cols, rows) => {
      link.post({ type: 'resize', cols, rows })
    },
    fit: (width, height) => {
      link.post({ type: 'fit', width, ...(height === undefined ? {} : { height }) })
    },
    reflow: (width, height) => {
      link.post({ type: 'reflow', width, height })
    },
    onData: (next) => {
      listener = next
    },
    applicationCursor: () => mode,
    focus: () => {
      link.post({ type: 'focus' })
    },
    freeze: () => {
      link.post({ type: 'exit' })
    },
    dispose: () => {
      link.post({ type: 'dispose' })
    },
  }
}
