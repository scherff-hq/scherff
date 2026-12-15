import { fingerprint } from './pane-terminal'

export interface Question {
  question: string
  header?: string | undefined
  options: { label: string; description?: string | undefined }[]
  multiSelect?: boolean | undefined
  preview?: true | undefined
}

export type AnswerPick = { option: number } | { options: number[] } | { text: string }
export type KeyStep = { keys: string[]; select?: number } | { literal: string }
export type ScreenState = 'open' | 'typing' | 'closed' | 'review' | 'moved'
export type QuestionPresence = 'open' | 'moved' | 'closed'

export const QUESTION_FOOTER = 'Esc to cancel'
const FOOTER_SEEN = /esc to cancel/i
export const OTHER_PLACEHOLDER = 'Type something'
export const REVIEW_NEEDLES = ['Review your answers', 'Ready to submit your answers?']
const REVIEW_TAIL_LINES = 30
const TRANSCRIPT_LINE = /^(\s|[⏺⎿])/

export function liveFooterIndex(lines: string[], footer: RegExp): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? ''
    if (/^\s/.test(line) || !footer.test(line)) continue
    let next = i + 1
    while (next < lines.length && (lines[next] ?? '').trim() === '') next++
    if (next >= lines.length || !TRANSCRIPT_LINE.test(lines[next] ?? '')) return i
  }
  return -1
}

const normalise = (s: string) => s.replace(/[─-╿]/g, ' ').replace(/\s+/g, ' ').trim()

const tmuxLiteral = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/;$/, '\\;')

export function answerKeys(questions: Question[], picks: AnswerPick[]): KeyStep[] {
  const steps: KeyStep[] = []
  questions.forEach((q, i) => {
    const pick = picks[i]
    if (pick === undefined) return
    if ('option' in pick && q.preview) steps.push({ keys: [String(pick.option + 1)], select: pick.option + 1 }, { keys: ['Enter'] })
    else if ('option' in pick) steps.push({ keys: [String(pick.option + 1)] })
    else if ('options' in pick) {
      for (const o of pick.options) steps.push({ keys: [String(o + 1)] })
      steps.push({ keys: ['Right'] })
    } else steps.push({ keys: [String(q.options.length + 1)] }, { literal: tmuxLiteral(pick.text) }, { keys: ['Enter'] })
  })
  if (questions.length > 1 || questions.some((q) => q.multiSelect)) steps.push({ keys: ['1'] })
  return steps
}

function reviewTail(pane: string, text: string, questions: Question[]): string {
  const marks = [QUESTION_FOOTER, ...questions.map((q) => normalise(q.question))].filter((m) => m !== '')
  let tail: string | undefined
  let latest = -1
  for (const mark of marks) {
    const at = text.lastIndexOf(mark)
    if (at > latest) {
      latest = at
      tail = text.slice(at + mark.length)
    }
  }
  return tail ?? normalise(pane.split('\n').slice(-REVIEW_TAIL_LINES).join('\n'))
}

export function selectedOption(pane: string): number | undefined {
  for (const line of pane.split('\n')) {
    const m = /^❯ (\d+)\. /.exec(normalise(line))
    if (m) return Number(m[1])
  }
  return undefined
}

function cursorQuestion(lines: string[], questions: Question[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^❯ (\d+)\. (.+)$/.exec(lines[i] ?? '')
    if (!m) continue
    const shown = fingerprint(m[2] ?? '')
    if (shown === '') return -1
    return questions.findIndex((q) => {
      const label = fingerprint(q.options[Number(m[1]) - 1]?.label ?? '')
      return label !== '' && (shown.startsWith(label) || label.startsWith(shown))
    })
  }
  return -1
}

function questionOrder(pane: string, lines: string[], questions: Question[]): ScreenState | undefined {
  const print = fingerprint(pane)
  const at = questions.map((q) => print.lastIndexOf(fingerprint(q.question)))
  if (at.every((i) => i < 0)) {
    const shown = cursorQuestion(lines, questions)
    if (shown < 0) return 'closed'
    return shown > 0 ? 'moved' : undefined
  }
  const first = at[0] ?? -1
  return questions.length > 1 && at.some((i) => i > first) ? 'moved' : undefined
}

export function questionScreen(pane: string, questions: Question[]): ScreenState {
  const text = normalise(pane)
  const tail = reviewTail(pane, text, questions)
  if (REVIEW_NEEDLES.some((n) => tail.includes(n))) return 'review'
  if (liveFooterIndex(pane.split('\n'), FOOTER_SEEN) < 0) return 'closed'
  const lines = pane.split('\n').map(normalise)
  const placed = questionOrder(pane, lines, questions)
  if (placed !== undefined) return placed
  const typing = questions.some((q) => {
    const prefix = `❯ ${String(q.options.length + 1)}. `
    return lines.some((t) => t.startsWith(prefix) && !t.slice(prefix.length).startsWith(OTHER_PLACEHOLDER))
  })
  return typing ? 'typing' : 'open'
}

export function findQuestion(pane: string, questions: Question[]): QuestionPresence {
  const state = questionScreen(pane, questions)
  if (state === 'closed') return 'closed'
  return state === 'open' || state === 'typing' ? 'open' : 'moved'
}
