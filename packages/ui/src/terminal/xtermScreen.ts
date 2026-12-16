import type { Screen, ScreenFactory } from './screen'

const FONT = 'ui-monospace, SFMono-Regular, Menlo, monospace'
const FONT_SIZE = 14
const FONT_MIN = 9
const FONT_MAX = 24
const SCROLLBACK = 5000
const LINE_HEIGHT = 1.2
const PADDING = 16
const SCROLLBAR_SLACK = 24
const MIN_COLS = 24
const MIN_ROWS = 6

export function fitFont(width: number, height: number | undefined, box: { width: number; height: number }, size: { cols: number; rows: number }): number {
  const byWidth = Math.floor((FONT_SIZE * (width - PADDING)) / (box.width * size.cols))
  if (byWidth <= FONT_SIZE) return Math.max(FONT_MIN, byWidth)
  const roomy = Math.floor((FONT_SIZE * (width - PADDING - SCROLLBAR_SLACK)) / (box.width * size.cols))
  const byHeight = height === undefined ? FONT_SIZE : Math.floor((FONT_SIZE * (height - PADDING - SCROLLBAR_SLACK)) / (box.height * size.rows))
  return Math.max(FONT_SIZE, Math.min(FONT_MAX, roomy, byHeight))
}

function charBox(host: HTMLElement, fontSize: number): { width: number; height: number } | undefined {
  const probe = host.ownerDocument.createElement('canvas').getContext('2d')
  if (probe === null) return undefined
  probe.font = `${String(fontSize)}px ${FONT}`
  return { width: probe.measureText('M').width, height: Math.ceil(fontSize * LINE_HEIGHT) }
}

export function xtermScreen(host: HTMLElement): ScreenFactory {
  return async (size) => {
    const { Terminal } = await import('@xterm/xterm')
    const term = new Terminal({
      cols: size.cols,
      rows: size.rows,
      scrollback: SCROLLBACK,
      fontFamily: FONT,
      fontSize: FONT_SIZE,
      cursorBlink: true,
      theme: { background: '#000000', foreground: '#ffffff', cursor: '#ffffff', cursorAccent: '#8774e1', selectionBackground: 'rgba(135, 116, 225, .45)' },
    })
    term.open(host)
    const screen: Screen = {
      write: (data, done) => {
        term.write(data, done)
      },
      reset: () => {
        term.reset()
      },
      resize: (cols, rows) => {
        term.resize(cols, rows)
      },
      fit: (width, height) => {
        if (width <= 0 || (height !== undefined && height <= 0)) return
        const box = charBox(host, FONT_SIZE)
        if (box === undefined) return
        if (box.width * term.cols === 0) return
        const fontSize = fitFont(width, height, box, term)
        if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize
      },
      reflow: (width, height) => {
        const box = charBox(host, FONT_SIZE)
        if (box === undefined || box.width === 0) return
        if (term.options.fontSize !== FONT_SIZE) term.options.fontSize = FONT_SIZE
        const cols = Math.max(MIN_COLS, Math.floor((width - PADDING) / box.width))
        const rows = Math.max(MIN_ROWS, Math.floor((height - PADDING) / box.height))
        if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows)
      },
      onData: (listener) => {
        term.onData(listener)
      },
      applicationCursor: () => term.modes.applicationCursorKeysMode,
      focus: () => {
        term.focus()
      },
      freeze: () => {
        term.options.disableStdin = true
      },
      dispose: () => {
        term.dispose()
      },
    }
    return screen
  }
}
