import type { Locale } from '@scherff/sdk/browser'
import type { Shown } from '../dom'
import { en } from './en'
import type { WebKey } from './keys'
import { tr } from './tr'

const catalogs: Record<Locale, Record<WebKey, string>> = { en, tr }
const PLACEHOLDER = /\{(\w+)\}/g

let current: Locale = 'en'

export function setUiLocale(locale: Locale): void {
  current = locale
}

export function translate(locale: Locale, key: WebKey, params: Record<string, string | number> = {}): Shown {
  const text = catalogs[locale][key].replace(PLACEHOLDER, (whole, name: string) => {
    const value = params[name]
    return value === undefined ? whole : String(value)
  })
  return text as Shown
}

export function ui(key: WebKey, params: Record<string, string | number> = {}): Shown {
  return translate(current, key, params)
}
