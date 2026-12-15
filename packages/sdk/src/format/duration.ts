import type { Locale } from '../i18n/keys'

const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60

const UNITS: Record<Locale, { second: string; minute: string; hour: string }> = {
  en: { second: 's', minute: 'min', hour: 'h' },
  tr: { second: 'sn', minute: 'dk', hour: 'sa' },
}

export function formatDuration(ms: number, locale: Locale): string {
  const units = UNITS[locale]
  const seconds = Math.max(0, Math.floor(ms / MS_PER_SECOND))
  if (seconds < SECONDS_PER_MINUTE) return `${String(seconds)} ${units.second}`
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE)
  if (minutes < MINUTES_PER_HOUR) return `${String(minutes)} ${units.minute}`
  return `${String(Math.floor(minutes / MINUTES_PER_HOUR))} ${units.hour}`
}
