import type { Locale, Mode } from '@scherff/sdk'
import type { InlineButton } from '../bot/api'
import { ui } from '../i18n/ui'

export function modeButton(locale: Locale, current: Mode): InlineButton {
  const next: Mode = current === 'desk' ? 'away' : 'desk'
  return { text: ui(locale, next === 'away' ? 'button.mode_away' : 'button.mode_desk'), data: `m:${next}` }
}
