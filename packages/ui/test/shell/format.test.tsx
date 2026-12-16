import { expect, test } from 'bun:test'
import { renderUi } from '../render'
import { Icon } from '../../src/ui/Icon'
import { ICONS, dayLabel, en, fileSize, initials, listTime, notice, setUiLocale, tr } from '@scherff/client'

const NOW = new Date(2026, 11, 9, 15, 30).getTime()

test('notice renders a catalog code with params in the given locale', () => {
  expect(String(notice('en', 'action_stale'))).not.toBe('')
  expect(String(notice('tr', 'not_supported', { provider: 'X' }))).toContain('X sağlayıcısı')
})

test('dayLabel uses catalog words for today and yesterday and a dated label otherwise', () => {
  setUiLocale('en')
  expect(String(dayLabel('en', NOW, NOW))).toBe(en['time.today'])
  expect(String(dayLabel('en', NOW - 86_400_000, NOW))).toBe(en['time.yesterday'])
  expect(String(dayLabel('tr', NOW - 86_400_000, NOW))).toBe(tr['time.yesterday'])
  expect(String(dayLabel('en', new Date(2026, 5, 3).getTime(), NOW))).toContain('June')
  expect(String(dayLabel('en', new Date(2025, 5, 3).getTime(), NOW))).toContain('2025')
})

test('listTime shows the clock today and the date before, and nothing for zero', () => {
  expect(String(listTime('en', NOW, NOW))).toMatch(/3:30/)
  expect(String(listTime('en', NOW - 3 * 86_400_000, NOW))).toMatch(/Dec/)
  expect(String(listTime('en', 0, NOW))).toBe('')
})

test('fileSize and initials', () => {
  expect(String(fileSize(512))).toBe('512 B')
  expect(String(fileSize(2048))).toBe('2.0 KB')
  expect(String(fileSize(3 * 1048576))).toBe('3.0 MB')
  setUiLocale('tr')
  expect(String(fileSize(512))).toBe('512 bayt')
  expect(String(fileSize(2048))).toBe('2.0 KB')
  setUiLocale('en')
  expect(initials('fix the bug', 'en')).toBe('FT')
  expect(initials('  ', 'en')).toBe('#')
  expect(initials('ışık yeni', 'tr')).toBe('IY')
})

test('icon builds an svg with a path in the svg namespace', () => {
  const view = renderUi(<Icon name="plus" size={24} color="#fff" testID="plus" />)
  const svg = view.getByTestId('plus')
  expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg')
  expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
  expect(svg.querySelector('path')?.getAttribute('d')).toBe(ICONS.plus)
})
