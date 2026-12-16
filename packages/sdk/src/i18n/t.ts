import { en } from './en'
import type { Locale, NoticeCode, NoticeParams } from './keys'
import { tr } from './tr'

const catalogs: Record<Locale, Record<NoticeCode, string>> = { en, tr }

const PLACEHOLDER = /\{(\w+)\}/g

export function t(locale: Locale, code: NoticeCode, params: NoticeParams = {}): string {
  return catalogs[locale][code].replace(PLACEHOLDER, (whole, name: string) => {
    const value = params[name]
    return value === undefined ? whole : String(value)
  })
}
