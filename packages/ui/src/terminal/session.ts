import type { ApiClient, Batcher, State, TermEvent, TerminalKey } from '@scherff/client'
import { createBatcher, notice, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import type { Screen, ScreenSlot } from './screen'

const PING_MS = 20_000
export const ALT_EXIT_HOLD_MS = 2_000

const ALT_EXITS = ['\x1b[?1049l', '\x1b[?1047l', '\x1b[?47l']
const ALT_ENTERS = ['\x1b[?1049h', '\x1b[?1047h', '\x1b[?47h']

function holdStart(text: string): number {
  const exit = Math.max(...ALT_EXITS.map((sequence) => text.lastIndexOf(sequence)))
  if (exit >= 0) return ALT_ENTERS.some((sequence) => text.slice(exit).includes(sequence)) ? -1 : exit
  const esc = text.lastIndexOf('\x1b')
  if (esc < 0) return -1
  const tail = text.slice(esc)
  return ALT_EXITS.some((sequence) => sequence.startsWith(tail)) ? esc : -1
}

export type Phase = 'connecting' | 'live' | 'ended' | 'lost'

export interface SessionEnv {
  state: State
  api: ApiClient
  toast: (text: Shown) => void
  schedule: (run: () => void, ms: number) => () => void
}

export interface SessionView {
  slot: ScreenSlot
  viewOnly(): void
  phase(phase: Phase): void
  abandon(): void
}

export interface Session {
  event(event: TermEvent): void
  press(key: TerminalKey): void
  refit(): void
  focus(): void
  close(): void
}

function paint(screen: Screen, view: { snapshot: string; cursorX: number; cursorY: number; readOnly?: boolean | undefined }): void {
  const text = view.snapshot.split('\n').join('\r\n')
  screen.write(view.readOnly === true ? text : `${text}\x1b[${String(view.cursorY + 1)};${String(view.cursorX + 1)}H`)
}

class StreamSession implements Session {
  private streamId: string | undefined
  private screen: Screen | undefined
  private readonly early: TermEvent[] = []
  private phase: Phase = 'connecting'
  private batcher: Batcher | undefined
  private cancelPing: (() => void) | undefined
  private closed = false
  private readOnly = false
  private held = ''
  private cancelHold: (() => void) | undefined

  constructor(
    private readonly env: SessionEnv,
    private readonly view: SessionView,
    conversationId: string,
  ) {
    this.run(conversationId).catch(() => {
      if (this.closed) return
      view.abandon()
      env.toast(ui('term.open_failed'))
    })
  }

  event(event: TermEvent): void {
    if (this.closed || this.over()) return
    if (this.screen === undefined) this.early.push(event)
    else this.handle(this.screen, event)
  }

  press(key: TerminalKey): void {
    const screen = this.screen
    if (!this.isLive() || screen === undefined || this.readOnly) return
    this.batcher?.push(key.sequence(screen.applicationCursor()))
    screen.focus()
  }

  focus(): void {
    if (this.isLive() && !this.readOnly) this.screen?.focus()
  }

  refit(): void {
    const screen = this.screen
    if (screen === undefined) return
    const { slot } = this.view
    if (this.readOnly) screen.reflow(slot.width(), slot.height())
    else screen.fit(slot.width(), slot.height())
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.shut()
    this.drop()
    this.screen?.dispose()
    if (this.streamId !== undefined && !this.over()) this.env.api.termClose(this.streamId).catch(() => undefined)
  }

  private isLive(): boolean {
    return this.phase === 'live'
  }

  private over(): boolean {
    return this.phase === 'ended' || this.phase === 'lost'
  }

  private shut(): void {
    this.cancelPing?.()
    this.cancelPing = undefined
    this.batcher?.stop()
  }

  private finish(phase: 'ended' | 'lost'): void {
    if (this.over()) return
    this.shut()
    this.drop()
    this.screen?.freeze()
    this.phase = phase
    this.view.phase(phase)
  }

  private lose = (): void => {
    const id = this.streamId
    this.finish('lost')
    if (id !== undefined) this.env.api.termClose(id).catch(() => undefined)
  }

  private arm(): void {
    this.cancelPing = this.env.schedule(() => {
      const id = this.streamId
      if (this.closed || id === undefined || !this.isLive()) return
      this.env.api.termPing(id).then(
        () => {
          if (!this.closed && this.isLive()) this.arm()
        },
        () => {
          if (!this.closed) this.lose()
        },
      )
    }, PING_MS)
  }

  private handle(screen: Screen, event: TermEvent): void {
    if (event.streamId !== this.streamId) return
    if (event.type === 'term.data') this.write(screen, event.data)
    else if (event.type === 'term.reset') {
      this.drop()
      screen.reset()
      screen.resize(event.view.cols, event.view.rows)
      screen.fit(this.view.slot.width(), this.view.slot.height())
      paint(screen, event.view)
      this.view.slot.scrollEnd()
    } else this.finish('ended')
  }

  private drop(): void {
    this.cancelHold?.()
    this.cancelHold = undefined
    this.held = ''
  }

  private write(screen: Screen, data: string): void {
    const text = this.held + data
    const pending = ALT_EXITS.some((sequence) => this.held.startsWith(sequence)) ? this.held.length : 0
    this.drop()
    const found = holdStart(text.slice(pending))
    const at = found < 0 ? -1 : found + pending
    if (at < 0) {
      screen.write(text)
      return
    }
    if (at > 0) screen.write(text.slice(0, at))
    this.held = text.slice(at)
    this.cancelHold = this.env.schedule(() => {
      const held = this.held
      this.drop()
      screen.write(held)
    }, ALT_EXIT_HOLD_MS)
  }

  private send = async (text: string): Promise<void> => {
    const id = this.streamId
    if (id === undefined) return
    const result = await this.env.api.termInput(id, { typed: text })
    if (!result.ok) throw new Error(result.code)
  }

  private async run(conversationId: string): Promise<void> {
    const { env, view } = this
    const opened = await env.api.termOpen(conversationId)
    if (!('streamId' in opened)) {
      if (this.closed) return
      view.abandon()
      env.toast(notice(env.state.locale, opened.code, opened.params))
      return
    }
    this.streamId = opened.streamId
    const screen = this.closed ? undefined : await view.slot.create({ cols: opened.cols, rows: opened.rows })
    if (this.closed || screen === undefined) {
      screen?.dispose()
      env.api.termClose(opened.streamId).catch(() => undefined)
      return
    }
    this.screen = screen
    this.readOnly = opened.readOnly === true
    if (this.readOnly) this.holdView(screen)
    else this.holdInput(screen)
    paint(screen, opened)
    view.slot.scrollEnd()
    this.phase = 'live'
    view.phase('live')
    for (const event of this.early.splice(0)) this.handle(screen, event)
    if (!this.isLive()) return
    this.arm()
    if (!this.readOnly) screen.focus()
  }

  private holdView(screen: Screen): void {
    this.view.viewOnly()
    screen.freeze()
    screen.reflow(this.view.slot.width(), this.view.slot.height())
  }

  private holdInput(screen: Screen): void {
    this.batcher = createBatcher({ send: this.send, fail: this.lose })
    screen.onData((typed) => {
      if (this.isLive()) this.batcher?.push(typed)
    })
    screen.fit(this.view.slot.width(), this.view.slot.height())
  }
}

export function startSession(env: SessionEnv, view: SessionView, conversationId: string): Session {
  return new StreamSession(env, view, conversationId)
}
