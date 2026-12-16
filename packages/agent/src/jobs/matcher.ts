import { JOB_PATTERN_KEYS, JOB_TEXT_MAX, type JobPatternKey, type JobPatterns } from '@scherff/protocol'

export type Matcher = Partial<Record<JobPatternKey, RegExp>>

export interface Counted {
  done: number
  fail: number
  diff: number
  current?: string
}

export function compilePatterns(patterns: JobPatterns | undefined): Matcher | { invalid: JobPatternKey } {
  const matcher: Matcher = {}
  for (const key of JOB_PATTERN_KEYS) {
    const source = patterns?.[key]
    if (source === undefined) continue
    try {
      matcher[key] = new RegExp(source)
    } catch {
      return { invalid: key }
    }
  }
  return matcher
}

export interface ScanLimits {
  maxLineChars: number
  outOfTime(): boolean
}

export interface Scanned extends Counted {
  processed: number
}

export function scanLines(matcher: Matcher, lines: string[], limits: ScanLimits): Scanned {
  const counted: Scanned = { done: 0, fail: 0, diff: 0, processed: 0 }
  for (const full of lines) {
    if (counted.processed > 0 && limits.outOfTime()) break
    const line = full.slice(0, limits.maxLineChars)
    if (matcher.done?.test(line) === true) counted.done += 1
    if (matcher.fail?.test(line) === true) counted.fail += 1
    if (matcher.diff?.test(line) === true) counted.diff += 1
    const hit = matcher.current?.exec(line)
    if (hit) counted.current = (hit[1] ?? hit[0]).slice(0, JOB_TEXT_MAX)
    counted.processed += 1
  }
  return counted
}
