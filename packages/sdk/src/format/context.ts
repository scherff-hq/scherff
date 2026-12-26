import type { Locale } from '../i18n/keys'

const WARN_RATIO = 0.8
const MILLION = 1_000_000
const TEN_THOUSAND = 10_000
const THOUSAND = 1000

const PERCENT: Record<Locale, (value: number) => string> = {
  en: (value) => `${String(value)}%`,
  tr: (value) => `%${String(value)}`,
}

const LABEL: Record<Locale, string> = { en: 'context', tr: 'bağlam' }

export function compact(n: number): string {
  if (n >= MILLION) return `${String(Number((n / MILLION).toFixed(1)))}M`
  if (n >= TEN_THOUSAND) return `${String(Math.round(n / THOUSAND))}k`
  if (n >= THOUSAND) return `${(Math.round(n / 100) / 10).toFixed(1)}k`
  return String(n)
}

export function contextLine(used: number, limit: number, locale: Locale): string {
  const percent = PERCENT[locale](Math.round((used / limit) * 100))
  return `${LABEL[locale]} ${compact(used)} / ${compact(limit)} (${percent})`
}

export function formatContext(used: number, limit: number, locale: Locale): string {
  const warn = used / limit >= WARN_RATIO ? '⚠️ ' : ''
  return `${warn}🧠 ${contextLine(used, limit, locale)}`
}
