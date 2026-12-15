import { afterEach, describe, expect, test } from 'bun:test'
import { en, resolveLocale, setLocale, t, tr, type MessageKey } from '../src/index'

afterEach(() => {
  setLocale('en')
})

describe('catalogs', () => {
  test('every en key exists in tr and vice versa', () => {
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort())
  })

  test('both catalogs use the same placeholders per key', () => {
    const holders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
    for (const key of Object.keys(en) as MessageKey[]) expect(holders(tr[key])).toEqual(holders(en[key]))
  })

  test('no catalog text is empty', () => {
    for (const key of Object.keys(en) as MessageKey[]) {
      expect(en[key].length).toBeGreaterThan(0)
      expect(tr[key].length).toBeGreaterThan(0)
    }
  })
})

describe('t', () => {
  test('renders the active locale and fills placeholders', () => {
    setLocale('en')
    expect(t('sessionList.empty')).toBe(en['sessionList.empty'])
    expect(t('wrapper.accountChoice', { count: 3 })).toContain('3')
    setLocale('tr')
    expect(t('sessionList.empty')).toBe(tr['sessionList.empty'])
    expect(t('sessionList.empty')).not.toBe(en['sessionList.empty'])
  })

  test('a missing parameter is left visible rather than throwing', () => {
    expect(t('wrapper.accountChoice')).toContain('{count}')
  })
})

describe('resolveLocale', () => {
  test('config wins over LANG, LANG over the default', () => {
    expect(resolveLocale('tr', { LANG: 'en_US.UTF-8' })).toBe('tr')
    expect(resolveLocale(undefined, { LANG: 'tr_TR.UTF-8' })).toBe('tr')
    expect(resolveLocale(undefined, { LANG: 'de_DE.UTF-8' })).toBe('en')
    expect(resolveLocale(undefined, {})).toBe('en')
  })
})
