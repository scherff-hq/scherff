import type { Locale } from '@scherff/sdk'
import { en } from './en'
import type { TelegramKey } from './keys'
import { tr } from './tr'

const catalogs: Record<Locale, Record<TelegramKey, string>> = { en, tr }

export function ui(locale: Locale, key: TelegramKey, params: Record<string, string> = {}): string {
  return catalogs[locale][key].replace(/\{(\w+)\}/g, (match, name: string) => params[name] ?? match)
}
