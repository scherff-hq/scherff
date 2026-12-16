import { describe, expect, test } from 'bun:test'
import { en } from '../src/i18n/en'
import { tr } from '../src/i18n/tr'
import { labelText, noticeText, refusalText } from '../src/render'

describe('render helpers', () => {
  test('labelText returns the catalog text for a code and the raw text for a text label', () => {
    expect(labelText('en', { code: 'refused' })).toBe(en.refused)
    expect(labelText('tr', { code: 'refused' })).toBe(tr.refused)
    expect(labelText('en', { text: 'Open <b>' })).toBe('Open <b>')
  })

  test('labelText fills the params of a code', () => {
    expect(labelText('en', { code: 'trust_ask', params: { cwd: '/work/x' } })).toContain('/work/x')
  })

  test('refusalText gives the catalog text of the refusal code with its params', () => {
    expect(refusalText('en', { ok: false, code: 'refused' })).toBe(en.refused)
    expect(refusalText('tr', { ok: false, code: 'trust_ask', params: { cwd: '/w' } })).toContain('/w')
  })

  test('noticeText gives the catalog text of a notice block', () => {
    expect(noticeText('tr', { type: 'notice', code: 'trusted' })).toBe(tr.trusted)
  })

  test('the install notices carry the provider, the machine and the reason', () => {
    const params = { provider: 'Gemini', name: 'Mac', error: 'exit 3' }
    expect(noticeText('en', { type: 'notice', code: 'installing', params })).toBe('⏳ Installing Gemini (Mac)')
    expect(noticeText('tr', { type: 'notice', code: 'provider_installed', params })).toBe('✅ Gemini kuruldu (Mac)')
    expect(noticeText('en', { type: 'notice', code: 'provider_install_error', params })).toBe('❌ Gemini could not be installed: exit 3')
  })
})
