import { en } from './en'
import type { Locale, NoticeCode, NoticeParams } from './keys'
import { tr } from './tr'

const catalogs: Record<Locale, Partial<Record<NoticeCode, string>>> = { en, tr }

const PLACEHOLDER = /\{(\w+)\}/g

export function t(locale: Locale, code: NoticeCode, params: NoticeParams = {}): string {
  const text = catalogs[locale][code]
  if (text === undefined) return t(locale, 'notice_unknown', { code })
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const value = params[name]
    return value === undefined ? whole : String(value)
  })
}
