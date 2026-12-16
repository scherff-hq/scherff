import { expect, test } from 'bun:test'
import { clampPane, dockFits, paneWidth, parseShare, shareOf } from '../../src/terminal/dock'
import { POPOUT_LABEL_PREFIX, popoutHref, popoutLabel, popoutTarget } from '../../src/terminal/popout'
import { tokens } from '../../src/theme/tokens'

const { termMin, termMainMin, termDefaultShare } = tokens.size

test('the split only fits when both sides keep their minimum width', () => {
  expect(dockFits(termMin + termMainMin)).toBe(true)
  expect(dockFits(termMin + termMainMin - 1)).toBe(false)
})

test('the terminal pane never gets narrower than its minimum or leaves the chat below its minimum', () => {
  const viewport = 1440
  expect(clampPane(10, viewport)).toBe(termMin)
  expect(clampPane(5000, viewport)).toBe(viewport - termMainMin)
  expect(clampPane(600.4, viewport)).toBe(600)
})

test('the pane takes half of the screen until a share is chosen and keeps the share when the window changes', () => {
  expect(paneWidth(undefined, 1440)).toBe(Math.round(1440 * termDefaultShare))
  expect(paneWidth(0.6, 1440)).toBe(864)
  expect(paneWidth(0.6, 1000)).toBe(520)
  expect(paneWidth(0.1, 1000)).toBe(termMin)
  expect(shareOf(720, 1440)).toBe(0.5)
})

test('only a share strictly between zero and one is read back from storage', () => {
  expect(parseShare('0.4')).toBe(0.4)
  expect(parseShare(null)).toBeUndefined()
  expect(parseShare('')).toBeUndefined()
  expect(parseShare('abc')).toBeUndefined()
  expect(parseShare('0')).toBeUndefined()
  expect(parseShare('1')).toBeUndefined()
  expect(parseShare('-0.2')).toBeUndefined()
})

test('the pop out address carries the session id on the page that is open and is read back from the query', () => {
  const href = popoutHref('https://hub.example.test/p/', 'a b&c')
  expect(href).toBe('https://hub.example.test/p/?term=a%20b%26c')
  expect(popoutTarget(new URL(href).search)).toBe('a b&c')
  expect(popoutHref('index.html', 'X1')).toBe('index.html?term=X1')
})

test('a page without a terminal query is the normal app and an empty value is ignored', () => {
  expect(popoutTarget('')).toBeUndefined()
  expect(popoutTarget('?other=1')).toBeUndefined()
  expect(popoutTarget('?term=')).toBeUndefined()
})

test('every session gets its own window name so a second pop out focuses the first', () => {
  expect(popoutLabel('X1')).toBe(`${POPOUT_LABEL_PREFIX}X1`)
  expect(popoutLabel('X1')).not.toBe(popoutLabel('X2'))
})
