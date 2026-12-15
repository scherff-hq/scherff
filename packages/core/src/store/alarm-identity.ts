import { createHash } from 'node:crypto'
import { Cron } from 'croner'
import type { AlarmSchedule } from '../alarms/schedule'
import type { Alarm, AlarmTarget } from './alarms'

const SAME_TIME_MS = 10 * 60_000
const SAMPLE_STARTS = [Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 8, 13, 17), Date.UTC(2024, 2, 15), Date.UTC(2024, 6, 1), Date.UTC(2024, 9, 20)]
const SAMPLE_FIRES = 8

export function normalisePrompt(prompt: string): string {
  return prompt.trim().replace(/\s+/g, ' ')
}

function cronFingerprint(s: Extract<AlarmSchedule, { kind: 'cron' }>): string {
  const plain = `${s.cron.trim().split(/\s+/).join(' ')}|${s.timezone}`
  try {
    const job = new Cron(s.cron, { timezone: s.timezone, paused: true })
    const fires = SAMPLE_STARTS.flatMap((start) => {
      const found: number[] = []
      let at = new Date(start - 1)
      while (found.length < SAMPLE_FIRES) {
        const next = job.nextRun(at)
        if (next === null) break
        found.push(next.getTime())
        at = next
      }
      return found
    })
    return fires.length === 0 ? plain : fires.join(',')
  } catch {
    return plain
  }
}

function targetIdentity(t: AlarmTarget): string[] {
  return t.kind === 'conversation' ? ['conversation', t.conversationId] : ['session', t.machineId, t.cwd]
}

function scheduleIdentity(s: AlarmSchedule): (string | number)[] {
  return s.kind === 'once' ? ['once', Math.floor(s.runAt / SAME_TIME_MS)] : ['cron', cronFingerprint(s)]
}

export function dedupKey(alarm: Alarm): string {
  const identity = JSON.stringify([targetIdentity(alarm.target), scheduleIdentity(alarm.schedule), normalisePrompt(alarm.prompt)])
  return createHash('sha256').update(identity).digest('hex')
}

export function sameSchedule(a: AlarmSchedule, b: AlarmSchedule): boolean {
  if (a.kind === 'once') return b.kind === 'once' && Math.abs(a.runAt - b.runAt) < SAME_TIME_MS
  return b.kind === 'cron' && cronFingerprint(a) === cronFingerprint(b)
}

export function sameTarget(a: AlarmTarget, b: AlarmTarget): boolean {
  return targetIdentity(a).join('\n') === targetIdentity(b).join('\n')
}

export function targetColumns(t: AlarmTarget): (string | null)[] {
  if (t.kind === 'conversation') return [t.conversationId, null, null, null, null, null]
  return [null, t.machineId, t.cwd, t.provider, t.accountId ?? null, t.sessionName ?? null]
}
