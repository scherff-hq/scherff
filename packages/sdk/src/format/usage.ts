import type { Usage, UsageLimit } from '@scherff/protocol'
import type { Locale } from '../i18n/keys'

export interface FormatOptions {
  locale: Locale
  now: number
  timeZone?: string
}

interface UsageWords {
  intl: string
  windows: Record<UsageLimit['window'], string>
  used: string
  unknown: string
  done: string
  resets: string
  percent: (value: number) => string
}

const WORDS: Record<Locale, UsageWords> = {
  en: {
    intl: 'en-GB',
    windows: { session: 'session', weekly: 'weekly', daily: 'daily', monthly: 'monthly', other: 'limit' },
    used: 'used up',
    unknown: 'quota unavailable',
    done: 'reset',
    resets: 'resets',
    percent: (v) => `${String(v)}%`,
  },
  tr: {
    intl: 'tr-TR',
    windows: { session: 'oturum', weekly: 'haftalık', daily: 'günlük', monthly: 'aylık', other: 'limit' },
    used: 'bitti',
    unknown: 'kota okunamadı',
    done: 'sıfırlandı',
    resets: 'sıfırlanma',
    percent: (v) => `%${String(v)}`,
  },
}

interface UsageWindow {
  utilization: number
  resetsAt?: string | undefined
}

function clockTime(d: Date, o: FormatOptions): string {
  return new Intl.DateTimeFormat(WORDS[o.locale].intl, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(o.timeZone === undefined ? {} : { timeZone: o.timeZone }),
  }).format(d)
}

function weekday(d: Date, o: FormatOptions): string {
  return new Intl.DateTimeFormat(WORDS[o.locale].intl, { weekday: 'short', ...(o.timeZone === undefined ? {} : { timeZone: o.timeZone }) }).format(d)
}

function dayKey(d: Date | number, o: FormatOptions): string {
  return new Intl.DateTimeFormat('en-CA', o.timeZone === undefined ? {} : { timeZone: o.timeZone }).format(d)
}

export function formatReset(iso: string | undefined, o: FormatOptions): string {
  if (iso === undefined || iso === '') return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const words = WORDS[o.locale]
  if (d.getTime() <= o.now) return words.done
  const sameDay = dayKey(d, o) === dayKey(o.now, o)
  return `${words.resets} ${sameDay ? clockTime(d, o) : `${weekday(d, o)} ${clockTime(d, o)}`}`
}

const FULL = 100

function windowPart(name: string, w: UsageWindow | undefined, withDay: boolean, o: FormatOptions): string | undefined {
  if (!w) return undefined
  const words = WORDS[o.locale]
  const rounded = Math.round(w.utilization)
  const label = `${name} ${rounded >= FULL ? words.used : words.percent(rounded)}`
  if (w.resetsAt === undefined || w.resetsAt === '') return label
  const d = new Date(w.resetsAt)
  return `${label} (${withDay ? `${weekday(d, o)} ${clockTime(d, o)}` : clockTime(d, o)})`
}

function limitPart(limit: UsageLimit, o: FormatOptions): string | undefined {
  const word = WORDS[o.locale].windows[limit.window]
  return windowPart(limit.label === undefined ? word : `${limit.label} ${word}`, limit, limit.window !== 'session' && limit.window !== 'daily', o)
}

export function formatUsage(usage: Usage | undefined, o: FormatOptions): string {
  const words = WORDS[o.locale]
  const parts = [
    windowPart(words.windows.session, usage?.fiveHour, false, o),
    windowPart(words.windows.weekly, usage?.sevenDay, true, o),
    ...(usage?.limits ?? []).map((limit) => limitPart(limit, o)),
  ].filter((p) => p !== undefined)
  return (parts.length > 0 ? parts : [words.unknown]).join(' · ')
}
