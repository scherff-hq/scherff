import type { LabelRef } from './actions'
import type { Block } from './blocks'
import { t } from './i18n/t'
import type { Locale } from './i18n/keys'
import type { IntentResult } from './intents'

export type NoticeBlock = Extract<Block, { type: 'notice' }>

export function noticeText(locale: Locale, block: NoticeBlock): string {
  return t(locale, block.code, block.params)
}

export function labelText(locale: Locale, label: LabelRef): string {
  return 'code' in label ? t(locale, label.code, label.params) : label.text
}

export function refusalText(locale: Locale, result: Extract<IntentResult, { ok: false }>): string {
  return t(locale, result.code, result.params)
}
