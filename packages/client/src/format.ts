import { t } from '@scherff/sdk/browser'
import type { Conversation, Locale, NoticeCode, NoticeParams } from '@scherff/sdk/browser'
import { data } from './dom'
import type { Shown } from './dom'
import { translate, ui } from './i18n/ui'

const DAY_MS = 86_400_000

export function notice(locale: Locale, code: NoticeCode, params: NoticeParams = {}): Shown {
  return data(t(locale, code, params))
}

function sameDay(a: number, b: number): boolean {
  const first = new Date(a)
  const second = new Date(b)
  return first.getDate() === second.getDate() && first.getMonth() === second.getMonth() && first.getFullYear() === second.getFullYear()
}

const formats = new Map<string, Intl.DateTimeFormat>()

const CLOCK: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
const DAY_SHORT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
const fixed = new Map<Intl.DateTimeFormatOptions, Map<string, Intl.DateTimeFormat>>()

function fixedFormatter(locale: Locale, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let byLocale = fixed.get(options)
  if (byLocale === undefined) {
    byLocale = new Map()
    fixed.set(options, byLocale)
  }
  const known = byLocale.get(locale)
  if (known !== undefined) return known
  const made = new Intl.DateTimeFormat(locale, options)
  byLocale.set(locale, made)
  return made
}

function formatter(locale: Locale, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}:${JSON.stringify(options)}`
  const known = formats.get(key)
  if (known !== undefined) return known
  const made = new Intl.DateTimeFormat(locale, options)
  formats.set(key, made)
  return made
}

function clock(locale: Locale, ms: number): string {
  return fixedFormatter(locale, CLOCK).format(ms)
}

export function dayLabel(locale: Locale, ms: number, now: number): Shown {
  if (sameDay(ms, now)) return translate(locale, 'time.today')
  if (sameDay(ms, now - DAY_MS)) return translate(locale, 'time.yesterday')
  const year = new Date(ms).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' as const }
  return data(formatter(locale, { day: 'numeric', month: 'long', ...year }).format(ms))
}

export function messageTime(locale: Locale, ms: number): Shown {
  return data(clock(locale, ms))
}

export function listTime(locale: Locale, ms: number, now: number): Shown {
  if (ms === 0) return data('')
  if (sameDay(ms, now)) return data(clock(locale, ms))
  return data(fixedFormatter(locale, DAY_SHORT).format(ms))
}

export function fileSize(bytes: number): Shown {
  if (bytes < 1024) return ui('size.bytes', { size: bytes })
  const kilobytes = (bytes / 1024).toFixed(1)
  if (Number(kilobytes) < 1024) return ui('size.kb', { size: kilobytes })
  return ui('size.mb', { size: (bytes / 1_048_576).toFixed(1) })
}

export function titleOf(conversation: Conversation): string {
  return conversation.kind === 'control' ? ui('control.title') : conversation.title
}

export function initials(title: string, locale: Locale): string {
  const letters = title
    .split(/\s+/)
    .map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? '')
    .filter((letter) => letter !== '')
  if (letters.length > 0) return letters.slice(0, 2).join('').toLocaleUpperCase(locale)
  return Array.from(title.trim())[0] ?? '#'
}
