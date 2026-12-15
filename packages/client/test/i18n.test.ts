import { expect, test } from 'bun:test'
import { en } from '../src/i18n/en'
import { WEB_KEYS } from '../src/i18n/keys'
import { tr } from '../src/i18n/tr'

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort()

test('en and tr have exactly the same keys', () => {
  expect(Object.keys(en).sort()).toEqual([...WEB_KEYS].sort())
  expect(Object.keys(tr).sort()).toEqual([...WEB_KEYS].sort())
})

test('every entry is non-empty, html free and uses the same placeholders in both catalogs', () => {
  for (const key of WEB_KEYS) {
    expect(en[key].length).toBeGreaterThan(0)
    expect(tr[key].length).toBeGreaterThan(0)
    expect(en[key]).not.toMatch(/<\/?[a-z]+>/)
    expect(tr[key]).not.toMatch(/<\/?[a-z]+>/)
    expect({ key, names: placeholders(tr[key]) }).toEqual({ key, names: placeholders(en[key]) })
  }
})
