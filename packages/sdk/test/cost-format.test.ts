import { describe, expect, test } from 'bun:test'
import { formatCost } from '../src/format/cost'

describe('formatCost', () => {
  test('shows the estimate and the tokens in the locale', () => {
    expect(formatCost({ usd: 0.1234, tokens: 48_200 }, 'en')).toBe('≈ $0.12 · 48k tokens')
    expect(formatCost({ usd: 0.1234, tokens: 48_200 }, 'tr')).toBe('≈ $0,12 · 48k token')
  })

  test('below one cent it says so', () => {
    expect(formatCost({ usd: 0.004, tokens: 900 }, 'en')).toBe('≈ < $0.01 · 900 tokens')
    expect(formatCost({ usd: 0, tokens: 900 }, 'tr')).toBe('≈ < $0,01 · 900 token')
  })

  test('without dollars only the tokens are shown', () => {
    expect(formatCost({ tokens: 1_500_000 }, 'en')).toBe('1.5M tokens')
  })
})
