import type { Locale } from '../i18n/keys'
import { compact } from './context'

const CENT = 0.01

const TOKENS: Record<Locale, string> = { en: 'tokens', tr: 'token' }

function dollars(usd: number, locale: Locale): string {
  if (usd < CENT) return locale === 'tr' ? '< $0,01' : '< $0.01'
  const text = usd.toFixed(2)
  return `$${locale === 'tr' ? text.replace('.', ',') : text}`
}

export function formatCost(cost: { usd?: number; tokens: number }, locale: Locale): string {
  const tokens = `${compact(cost.tokens)} ${TOKENS[locale]}`
  return cost.usd === undefined ? tokens : `≈ ${dollars(cost.usd, locale)} · ${tokens}`
}
