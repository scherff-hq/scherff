import { JOB_TEXT_MAX } from './limits'

export interface JobReport {
  done: number
  fail: number
  log: number
  now?: string
  exit?: number
  bytes?: number
  total?: number
}

export interface JobEndInput {
  done: number
  fail: number
  total?: number | undefined
  exitCode?: number | undefined
}

export interface JobEnd {
  state: 'finished' | 'failed'
  reason?: 'incomplete'
}

const NUMBER_KEYS = ['done', 'fail', 'log', 'exit', 'bytes', 'total'] as const
const UNWANTED = /[\p{Cc}\uFFFD]/gu
const HALF_PAIR = /[\uD800-\uDBFF]$/

function fields(text: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const line of text.split('\n')) {
    const at = line.indexOf('=')
    if (at > 0) found.set(line.slice(0, at), line.slice(at + 1))
  }
  return found
}

function cleanText(raw: string): string {
  return raw.replace(UNWANTED, '').trim().slice(0, JOB_TEXT_MAX).replace(HALF_PAIR, '')
}

function wholeNumber(raw: string): number | undefined {
  const value = /^\d+$/.test(raw) ? Number(raw) : undefined
  return value !== undefined && Number.isSafeInteger(value) ? value : undefined
}

export function parseJobReport(text: string): JobReport | undefined {
  const found = fields(text)
  const numbers: Partial<Record<(typeof NUMBER_KEYS)[number], number>> = {}
  for (const key of NUMBER_KEYS) {
    const raw = found.get(key)
    if (raw === undefined) continue
    const value = wholeNumber(raw)
    if (value === undefined) return undefined
    numbers[key] = value
  }
  const { done, fail, log } = numbers
  if (done === undefined || fail === undefined || log === undefined) return undefined
  const now = cleanText(found.get('now') ?? '')
  return { ...numbers, done, fail, log, ...(now === '' ? {} : { now }) }
}

export function jobEndState({ done, fail, total, exitCode }: JobEndInput): JobEnd {
  if (exitCode !== undefined && exitCode !== 0) return { state: 'failed' }
  if (total !== undefined && done + fail < total) return { state: 'failed', reason: 'incomplete' }
  return { state: fail > 0 ? 'failed' : 'finished' }
}
