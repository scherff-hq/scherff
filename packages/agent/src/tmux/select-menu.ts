import { liveFooterIndex } from './question-screen'

export interface SelectMenu {
  question: string
  options: string[]
}

const FOOTER = /enter to confirm\s*·\s*esc to cancel/i
const OPTION = /^[❯>›]?\s*(\d+)\.\s+(.+)$/
const RULE = /^[─-╿\s]{8,}$/
const WINDOW_LINES = 40

const clean = (line: string): string => line.replace(/\s+$/, '')

function optionsAbove(lines: string[], from: number): { first: number; labels: string[] } | undefined {
  const found: { at: number; n: number; label: string }[] = []
  for (let i = from - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim()
    if (line === '') {
      if (found.length === 0) continue
      break
    }
    const m = OPTION.exec(line)
    if (m === null) {
      if (found.length === 0) continue
      break
    }
    found.unshift({ at: i, n: Number(m[1]), label: (m[2] ?? '').trim() })
  }
  const first = found[0]
  if (first === undefined || found.length < 2 || found.some((o, i) => o.n !== i + 1)) return undefined
  return { first: first.at, labels: found.map((o) => o.label) }
}

function titleAbove(lines: string[], from: number): string | undefined {
  let start = 0
  for (let i = from - 1; i >= 0; i--) {
    if (RULE.test(lines[i] ?? '') && (lines[i] ?? '').trim() !== '') {
      start = i + 1
      break
    }
  }
  for (let i = start; i < from; i++) {
    const text = (lines[i] ?? '').trim()
    if (text !== '') return text
  }
  return undefined
}

export function parseSelectMenu(pane: string): SelectMenu | undefined {
  const lines = pane.split('\n').map(clean).slice(-WINDOW_LINES)
  const footer = liveFooterIndex(lines, FOOTER)
  if (footer < 0) return undefined
  const options = optionsAbove(lines, footer)
  if (options === undefined) return undefined
  const question = titleAbove(lines, options.first)
  return question === undefined ? undefined : { question, options: options.labels }
}
