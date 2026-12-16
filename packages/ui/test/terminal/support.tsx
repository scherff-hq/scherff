import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import { applyEvent, setUiLocale } from '@scherff/client'
import { installDom } from '../dom'
import { ScreenEngineContext } from '../../src/terminal/engine'
import type { ScreenEngine } from '../../src/terminal/engine'
import type { Screen } from '../../src/terminal/screen'
import { InsetsOverrideContext } from '../../src/ui/safe'
import type { Insets } from '../../src/ui/safe'
import type { UiHost } from '../../src/host'
import { TerminalSlot } from '../../src/terminal/TerminalSlot'
import { conversation, flush, sessionWrap, ulid } from '../support'
import { renderUi } from '../render'

export { flush, ulid }

export const STREAM = ulid(900)
export const CONV = 1

export interface FakeScreen extends Screen {
  size: { cols: number; rows: number }
  writes: string[]
  resets: number
  resizes: [number, number][]
  fits: number[]
  fitted: [number, number | undefined][]
  reflows: [number, number][]
  frozen: boolean
  disposed: boolean
  focused: number
  cursorKeys: boolean
  type(data: string): void
}

export function fakeScreen(size: { cols: number; rows: number }): FakeScreen {
  let listener: (data: string) => void = () => undefined
  const screen: FakeScreen = {
    size,
    writes: [],
    resets: 0,
    resizes: [],
    fits: [],
    fitted: [],
    reflows: [],
    frozen: false,
    disposed: false,
    focused: 0,
    cursorKeys: false,
    write: (data, done) => {
      screen.writes.push(data)
      done?.()
    },
    reset: () => {
      screen.resets += 1
    },
    resize: (cols, rows) => screen.resizes.push([cols, rows]),
    fit: (width, height) => {
      screen.fits.push(width)
      screen.fitted.push([width, height])
    },
    reflow: (width, height) => screen.reflows.push([width, height]),
    onData: (next) => {
      listener = next
    },
    applicationCursor: () => screen.cursorKeys,
    focus: () => {
      screen.focused += 1
    },
    freeze: () => {
      screen.frozen = true
    },
    dispose: () => {
      screen.disposed = true
    },
    type: (data) => {
      listener(data)
    },
  }
  return screen
}

type Reply = () => { status?: number; body: unknown }

export interface TermOptions {
  locale?: 'en' | 'tr'
  held?: boolean
  width?: number
  fontScale?: number
  engine?: ScreenEngine
  insets?: Insets
  host?: Partial<UiHost>
}

export function termRig(options: TermOptions = {}) {
  installDom()
  setUiLocale(options.locale ?? 'en')
  const screens: FakeScreen[] = []
  const toasts: string[] = []
  const reply: Record<'open' | 'input' | 'ping', Reply> = {
    open: () => ({ body: { streamId: STREAM, cols: 80, rows: 24, cursorX: 3, cursorY: 1, snapshot: 'one\ntwo' } }),
    input: () => ({ body: { ok: true } }),
    ping: () => ({ body: { ok: true } }),
  }
  const wrapped = sessionWrap(<TerminalSlot />, {
    boot: { locale: options.locale ?? 'en', conversations: [conversation(CONV)] },
    ...(options.host === undefined ? {} : { host: options.host }),
    toast: (text) => {
      toasts.push(String(text))
    },
    setup: (fake) => {
      fake.on('POST', 'term/open', () => reply.open())
      fake.on('POST', 'term/input', () => reply.input())
      fake.on('POST', 'term/ping', () => reply.ping())
      fake.on('POST', 'term/close', () => ({ body: { ok: true } }))
    },
  })
  const gate = options.held === true ? wrapped.fake.hold('POST', 'term/open') : undefined
  const element = (
    <ScreenEngineContext.Provider
      value={
        options.engine ??
        (() => (size) => {
          const screen = fakeScreen(size)
          screens.push(screen)
          return Promise.resolve(screen)
        })
      }
    >
      {wrapped.element}
    </ScreenEngineContext.Provider>
  )
  const view = renderUi(
    options.insets === undefined ? element : <InsetsOverrideContext.Provider value={options.insets}>{element}</InsetsOverrideContext.Provider>,
    {
      host: wrapped.session.host,
      ...(options.width === undefined ? {} : { width: options.width }),
      ...(options.fontScale === undefined ? {} : { fontScale: options.fontScale }),
    },
  )
  const { session } = wrapped
  const calls = (path: string) => wrapped.fake.calls.filter((call) => call.method === 'POST' && call.path === path)
  return {
    view,
    session,
    state: wrapped.state,
    fake: wrapped.fake,
    timers: wrapped.timers,
    toasts,
    screens,
    reply,
    gate,
    calls,
    open: (id = ulid(CONV)) => {
      act(() => {
        session.terminal.open(id)
      })
    },
    close: () => {
      act(() => {
        session.terminal.close()
      })
    },
    screen: (): FakeScreen => {
      const screen = screens.at(-1)
      if (screen === undefined) throw new Error('No screen')
      return screen
    },
    stateText: () => view.queryByTestId('term-state')?.textContent ?? '',
    event: (event: Record<string, unknown>) => {
      act(() => {
        applyEvent(wrapped.state, { seq: wrapped.state.seq + 1, at: 1, ...event } as never)
      })
    },
    ping: () => {
      act(() => {
        wrapped.timers.fire()
      })
    },
    click: (id: string) => {
      act(() => {
        fireEvent.click(view.getByTestId(id))
      })
    },
  }
}
