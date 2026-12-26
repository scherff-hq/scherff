import { describe, expect, test } from 'bun:test'
import { en } from '../src/i18n/en'
import { NOTICE_CODES } from '../src/i18n/keys'
import type { NoticeCode } from '../src/i18n/keys'
import { t } from '../src/i18n/t'
import { tr } from '../src/i18n/tr'

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort()

describe('notice catalogs', () => {
  test('every notice code has a non-empty entry in both catalogs', () => {
    for (const code of NOTICE_CODES) {
      expect(en[code].length).toBeGreaterThan(0)
      expect(tr[code].length).toBeGreaterThan(0)
    }
  })

  test('en and tr have exactly the same keys, all of them notice codes', () => {
    expect(Object.keys(en).sort()).toEqual([...NOTICE_CODES].sort())
    expect(Object.keys(tr).sort()).toEqual([...NOTICE_CODES].sort())
  })

  const NAMES_A_FORMAT: string[] = ['connection_format_unsupported']

  test('no notice text names Claude, so a text that every provider can reach carries the provider label instead', () => {
    const named = NOTICE_CODES.filter((code) => !NAMES_A_FORMAT.includes(code) && (/claude/i.test(en[code]) || /claude/i.test(tr[code])))
    expect(named).toEqual([])
  })

  test('en and tr use the same placeholders for every code', () => {
    for (const code of NOTICE_CODES) expect({ code, names: placeholders(tr[code]) }).toEqual({ code, names: placeholders(en[code]) })
  })

  test('catalog text is plain: no html tags', () => {
    for (const code of NOTICE_CODES) {
      expect(en[code]).not.toMatch(/<\/?[a-z]+>/)
      expect(tr[code]).not.toMatch(/<\/?[a-z]+>/)
    }
  })
})

describe('a notice code from a newer hub', () => {
  const newer = 'code_from_a_newer_hub' as NoticeCode

  test('reads as a request to update that names the code instead of throwing', () => {
    expect(t('en', newer, { cwd: '/x' })).toBe('Update the app to see this notice (code_from_a_newer_hub)')
    expect(t('tr', newer)).toBe('Bu bildirimi görmek için uygulamayı güncelle (code_from_a_newer_hub)')
  })
})

describe('provider notices', () => {
  const failures = ['provider_unknown', 'provider_failed', 'provider_limit', 'resume_failed'] as const
  const extra = { provider_auth: ['command'], provider_exited: ['code'], provider_exited_detail: ['code', 'error'] } as const

  test('failure notices name the provider and the machine', () => {
    for (const code of failures) {
      expect({ code, names: placeholders(en[code]) }).toEqual({ code, names: ['machine', 'provider'] })
      expect(placeholders(tr[code])).toEqual(placeholders(en[code]))
    }
  })

  test('auth and exit notices carry the command, the exit code and the last error line', () => {
    for (const [code, names] of Object.entries(extra)) {
      const key = code as keyof typeof extra
      expect({ code, names: placeholders(en[key]) }).toEqual({ code, names: [...names, 'machine', 'provider'].sort() })
      expect(placeholders(tr[key])).toEqual(placeholders(en[key]))
    }
    expect(placeholders(en.turn_stopped)).toEqual(['provider', 'reason'])
    expect(placeholders(tr.turn_stopped)).toEqual(['provider', 'reason'])
  })

  test('queued, compact_sent and held_header take the provider label', () => {
    for (const code of ['queued', 'compact_sent', 'held_header'] as const) {
      expect(placeholders(en[code])).toContain('provider')
      expect(placeholders(tr[code])).toContain('provider')
      expect(en[code]).not.toContain('Claude')
      expect(tr[code]).not.toContain('Claude')
    }
    expect(t('en', 'queued', { provider: 'Gemini' })).toContain('Gemini')
  })
})

describe('provider login notices', () => {
  test('the result notices name the provider and the machine and the failure one may carry a reason', () => {
    expect(placeholders(en.provider_login_ok)).toEqual(['machine', 'provider'])
    expect(placeholders(en.provider_login_failed)).toEqual(['machine', 'provider'])
    expect(placeholders(en.provider_login_failed_reason)).toEqual(['machine', 'provider', 'reason'])
    expect(placeholders(en.provider_login_link_too_long)).toEqual(['machine', 'provider'])
    for (const code of ['provider_login_ok', 'provider_login_failed', 'provider_login_failed_reason', 'provider_login_link_too_long'] as const) {
      expect(placeholders(tr[code])).toEqual(placeholders(en[code]))
    }
  })

  test('the login button needs no params in either language', () => {
    expect(placeholders(en.button_provider_login)).toEqual([])
    expect(placeholders(tr.button_provider_login)).toEqual([])
    expect(en.button_provider_login).toContain('🔑')
  })
})

describe('t', () => {
  test('fills params in the chosen locale', () => {
    expect(t('en', 'machine_offline', { machine: 'mac' })).toBe('💤 mac is offline')
    expect(t('tr', 'machine_offline', { machine: 'mac' })).toBe('💤 mac çevrimdışı')
    expect(t('tr', 'held_similar', { a: 1, b: 3 })).toBe('⚠️ 1. ve 3. mesaj aynı görünüyor')
  })

  test('a missing param stays literal', () => {
    expect(t('en', 'machine_offline')).toBe('💤 {machine} is offline')
    expect(t('tr', 'held_similar', { a: 1 })).toBe('⚠️ 1. ve {b}. mesaj aynı görünüyor')
  })

  test('param values are inserted verbatim, never re-expanded', () => {
    expect(t('en', 'machine_offline', { machine: '{machine}$&' })).toBe('💤 {machine}$& is offline')
  })

  test('texts without params come back unchanged', () => {
    expect(t('tr', 'done')).toBe('✅ Bitti')
    expect(t('en', 'done')).toBe('✅ Done')
  })
})
