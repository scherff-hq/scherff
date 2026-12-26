import { describe, expect, test } from 'bun:test'
import { formatContext } from '../src/format/context'
import { formatDuration } from '../src/format/duration'
import { formatReset, formatUsage, resetTime } from '../src/format/usage'

const NOW = Date.UTC(2026, 9, 26, 0, 0)
const usage = {
  fiveHour: { utilization: 9, resetsAt: '2026-10-26T02:00:00.000Z' },
  sevenDay: { utilization: 75, resetsAt: '2026-10-31T09:00:00.000Z' },
}
const istanbul = { now: NOW, timeZone: 'Europe/Istanbul' }

describe('formatUsage', () => {
  test('local time and weekday', () => {
    expect(formatUsage(usage, { locale: 'tr', ...istanbul })).toBe('oturum %9 (05:00) · haftalık %75 (Cmt 12:00)')
    expect(formatUsage(usage, { locale: 'en', ...istanbul })).toBe('session 9% (05:00) · weekly 75% (Sat 12:00)')
  })

  test('all seven weekday abbreviations', () => {
    const days = Array.from({ length: 7 }, (_, i) =>
      formatUsage(
        { sevenDay: { utilization: 0, resetsAt: new Date(Date.UTC(2026, 9, 26 + i, 9)).toISOString() } },
        { locale: 'tr', now: NOW, timeZone: 'UTC' },
      ),
    )
    expect(days.map((d) => d.split('(')[1]?.split(' ')[0])).toEqual(['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'])
  })

  test('follows the given timezone', () => {
    expect(formatUsage(usage, { locale: 'tr', now: NOW, timeZone: 'Asia/Tokyo' })).toBe('oturum %9 (11:00) · haftalık %75 (Cmt 18:00)')
  })

  test('rounds and handles missing parts', () => {
    expect(formatUsage({ fiveHour: { utilization: 3.6 } }, { locale: 'tr', ...istanbul })).toBe('oturum %4')
    expect(formatUsage(undefined, { locale: 'tr', ...istanbul })).toBe('kota okunamadı')
    expect(formatUsage({}, { locale: 'en', ...istanbul })).toBe('quota unavailable')
  })
})

describe('formatUsage limits', () => {
  const dec = { now: Date.UTC(2026, 11, 10, 0, 0), timeZone: 'Europe/Istanbul' }

  test('limits follow the windows', () => {
    const claude = {
      sevenDay: { utilization: 85, resetsAt: '2026-12-12T08:59:59.912223+00:00' },
      limits: [{ id: 'f', label: 'Fable', window: 'weekly' as const, utilization: 2, resetsAt: '2026-12-12T08:59:59.912381+00:00' }],
    }
    expect(formatUsage(claude, { locale: 'tr', ...dec })).toBe('haftalık %85 (Cmt 11:59) · Fable haftalık %2 (Cmt 11:59)')
    expect(formatUsage(claude, { locale: 'en', ...dec })).toBe('weekly 85% (Sat 11:59) · Fable weekly 2% (Sat 11:59)')
    const gemini = { limits: [{ id: 'g', label: 'Gemini Models', window: 'weekly' as const, utilization: 99.54, resetsAt: '2026-12-14T09:15:41Z' }] }
    expect(formatUsage(gemini, { locale: 'tr', ...dec })).toBe('Gemini Models haftalık bitti (Pzt 12:15)')
    expect(formatUsage(gemini, { locale: 'en', ...dec })).toBe('Gemini Models weekly used up (Mon 12:15)')
    expect(formatUsage({ sevenDay: { utilization: 100 } }, { locale: 'en', ...dec })).toBe('weekly used up')
    expect(formatUsage({ limits: [] }, { locale: 'en', ...dec })).toBe('quota unavailable')
  })

  test('window words and limits without a label', () => {
    const limits = [
      { id: 'a', window: 'daily' as const, utilization: 10 },
      { id: 'b', window: 'monthly' as const, utilization: 20 },
      { id: 'c', window: 'other' as const, utilization: 30 },
    ]
    expect(formatUsage({ limits }, { locale: 'tr', ...dec })).toBe('günlük %10 · aylık %20 · limit %30')
    expect(formatUsage({ limits }, { locale: 'en', ...dec })).toBe('daily 10% · monthly 20% · limit 30%')
  })
})

describe('resetTime', () => {
  test('gives only the time, with the day when it is another day, and nothing once it has passed', () => {
    const o = { locale: 'tr' as const, now: Date.parse('2026-10-25T21:30:00.000Z'), timeZone: 'Europe/Istanbul' }
    expect(resetTime('2026-10-26T02:00:00.000Z', o)).toBe('05:00')
    expect(resetTime('2026-10-31T09:00:00.000Z', o)).toBe('Cmt 12:00')
    expect(resetTime('2026-10-25T10:00:00.000Z', o)).toBe('')
    expect(resetTime(undefined, o)).toBe('')
  })
})

describe('formatReset', () => {
  test('empty, invalid, past, same day and later day', () => {
    const o = { locale: 'tr', ...istanbul } as const
    expect(formatReset(undefined, o)).toBe('')
    expect(formatReset('nonsense', o)).toBe('')
    expect(formatReset('2026-10-25T10:00:00.000Z', o)).toBe('sıfırlandı')
    expect(formatReset('2026-10-26T02:00:00.000Z', o)).toBe('sıfırlanma 05:00')
    expect(formatReset('2026-10-31T09:00:00.000Z', o)).toBe('sıfırlanma Cmt 12:00')
    expect(formatReset('2026-10-31T09:00:00.000Z', { ...o, locale: 'en' })).toBe('resets Sat 12:00')
    expect(formatReset('2026-10-25T10:00:00.000Z', { ...o, locale: 'en' })).toBe('reset')
  })
})

describe('formatContext', () => {
  test('compact counts, percent and warning', () => {
    expect(formatContext(142_000, 200_000, 'tr')).toBe('🧠 bağlam 142k / 200k (%71)')
    expect(formatContext(8_400, 200_000, 'tr')).toBe('🧠 bağlam 8.4k / 200k (%4)')
    expect(formatContext(160_000, 200_000, 'tr')).toBe('⚠️ 🧠 bağlam 160k / 200k (%80)')
    expect(formatContext(500_000, 1_000_000, 'tr')).toBe('🧠 bağlam 500k / 1M (%50)')
    expect(formatContext(500, 200_000, 'tr')).toBe('🧠 bağlam 500 / 200k (%0)')
    expect(formatContext(142_000, 200_000, 'en')).toBe('🧠 context 142k / 200k (71%)')
  })
})

describe('formatDuration', () => {
  test('seconds, minutes and hours', () => {
    expect(formatDuration(10_000, 'tr')).toBe('10 sn')
    expect(formatDuration(1_000, 'tr')).toBe('1 sn')
    expect(formatDuration(12_000, 'tr')).toBe('12 sn')
    expect(formatDuration(360_000, 'tr')).toBe('6 dk')
    expect(formatDuration(59_999, 'tr')).toBe('59 sn')
    expect(formatDuration(3_600_000, 'tr')).toBe('1 sa')
    expect(formatDuration(7_300_000, 'tr')).toBe('2 sa')
    expect(formatDuration(-5, 'tr')).toBe('0 sn')
    expect(formatDuration(360_000, 'en')).toBe('6 min')
    expect(formatDuration(10_000, 'en')).toBe('10 s')
    expect(formatDuration(3_600_000, 'en')).toBe('1 h')
  })
})
