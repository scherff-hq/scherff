import { en, type MessageKey } from './en'
import { tr } from './tr'

export type Locale = 'en' | 'tr'

const catalogs: Record<Locale, Record<MessageKey, string>> = { en, tr }

let current: Locale = 'en'

export function setLocale(locale: Locale): void {
  current = locale
}

export function currentLocale(): Locale {
  return current
}

export function resolveLocale(configured: Locale | undefined, env: Record<string, string | undefined>): Locale {
  if (configured !== undefined) return configured
  return /^tr(?:[_.@-]|$)/i.test(env.LANG ?? '') ? 'tr' : 'en'
}

export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  return catalogs[current][key].replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name]
    return value === undefined ? whole : String(value)
  })
}
