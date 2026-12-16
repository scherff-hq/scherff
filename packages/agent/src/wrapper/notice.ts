import type { Notice } from '@scherff/protocol'
import { en, type MessageKey } from '../i18n/en'
import { t } from '../i18n/t'

const CONTROL = /\p{Cc}/gu

export const stripControl = (text: string): string => text.replace(CONTROL, '')

export function noticeText(notice: Notice): string {
  const key = `notice.${notice.code}`
  const text = Object.hasOwn(en, key) ? t(key as MessageKey, notice.params ?? {}) : t('wrapper.syncNotice', { code: notice.code })
  return stripControl(text)
}
