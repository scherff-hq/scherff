import { expect, test } from 'bun:test'
import { en } from '../src/i18n/en'
import { TELEGRAM_KEYS } from '../src/i18n/keys'
import { tr } from '../src/i18n/tr'
import { ui } from '../src/i18n/ui'

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort()

test('en and tr have exactly the same keys', () => {
  expect(Object.keys(en).sort()).toEqual([...TELEGRAM_KEYS].sort())
  expect(Object.keys(tr).sort()).toEqual([...TELEGRAM_KEYS].sort())
})

test('every entry is non-empty, html free and uses the same placeholders in both catalogs', () => {
  for (const key of TELEGRAM_KEYS) {
    expect(en[key].length).toBeGreaterThan(0)
    expect(tr[key].length).toBeGreaterThan(0)
    expect(en[key]).not.toMatch(/<\/?[a-z]+>/)
    expect(tr[key]).not.toMatch(/<\/?[a-z]+>/)
    expect({ key, names: placeholders(tr[key]) }).toEqual({ key, names: placeholders(en[key]) })
  }
})

test('ui fills placeholders from the catalog of the locale', () => {
  expect(ui('en', 'media.location', { lat: '1.5', lon: '2.5' })).toContain('1.5')
  expect(ui('tr', 'topic.control_title')).toBe(tr['topic.control_title'])
  expect(ui('en', 'topic.control_title')).toBe(en['topic.control_title'])
})
