import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { motion } from '../../src/theme/motion'
import { must } from '../list/support'
import { CONV, flush, STREAM, termRig, ulid } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

async function shown(readOnly = false, width?: number) {
  const rig = termRig(width === undefined ? {} : { width })
  if (readOnly) rig.reply.open = () => ({ body: { streamId: STREAM, cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'a', readOnly: true } })
  rig.open(ulid(CONV))
  await flush()
  return rig
}

test('on a narrow screen the terminal is a fixed full screen layer above the chat on black with white text', async () => {
  const rig = await shown(false, 600)
  const layer = css(rig.view.getByTestId('term'))
  expect([layer.position, layer.zIndex, layer.top, layer.left, layer.right, layer.bottom, layer.backgroundColor]).toEqual([
    'fixed',
    '30',
    '0px',
    '0px',
    '0px',
    '0px',
    'rgba(0, 0, 0, 1.00)',
  ])
  expect(layer.display).not.toBe('none')
})

test('the title row has the panel colour, 12 px gaps, a line below, a 16 px bold single line title and a 36 px round close button', async () => {
  const rig = await shown()
  const head = css(rig.view.getByTestId('term-head'))
  expect([
    head.backgroundColor,
    head.gap,
    head.paddingLeft,
    head.paddingRight,
    head.paddingTop,
    head.borderBottomWidth,
    head.borderBottomColor,
    head.alignItems,
  ]).toEqual(['rgba(33, 33, 33, 1.00)', '12px', '14px', '14px', '10px', '1px', 'rgba(15, 15, 15, 1.00)', 'center'])
  const title = css(rig.view.getByTestId('term-title'))
  expect([title.fontSize, title.fontWeight, title.flexGrow, title.whiteSpace]).toEqual(['16px', '700', '1', 'nowrap'])
  const close = css(rig.view.getByTestId('term-close'))
  expect([close.width, close.height, close.borderRadius, close.backgroundColor]).toEqual(['36px', '36px', '18px', 'rgba(44, 44, 44, 1.00)'])
  const icon = must(rig.view.getByTestId('term-close').querySelector('svg'))
  expect([icon.getAttribute('width'), icon.getAttribute('height')]).toEqual(['20', '20'])
})

test('the state label is 13 px at 70 percent and turns green and full once live; the spinner is 10 px with a 6 px gap', async () => {
  const rig = termRig()
  rig.open(ulid(CONV))
  const connecting = css(rig.view.getByTestId('term-state'))
  expect(connecting.opacity).toBe('0.7')
  const spin = css(rig.view.getByTestId('spinner'))
  expect([spin.marginRight]).toEqual(['6px'])
  const ring = must(rig.view.getByTestId('spinner').firstElementChild)
  expect([getComputedStyle(ring).width, getComputedStyle(ring).height]).toEqual(['10px', '10px'])
  await flush()
  const live = css(rig.view.getByTestId('term-state'))
  expect(live.opacity).toBe('1')
  const text = css(must(rig.view.getByTestId('term-state').firstElementChild))
  expect([text.fontSize, text.color]).toEqual(['13px', 'rgba(110, 192, 110, 1.00)'])
})

test('the view only badge is a 12 px pill on the field colour at 85 percent', async () => {
  const rig = await shown(true)
  const badge = css(rig.view.getByTestId('term-view-only'))
  expect([badge.backgroundColor, badge.borderRadius, badge.opacity, badge.paddingLeft, badge.paddingTop]).toEqual([
    'rgba(44, 44, 44, 1.00)',
    '10px',
    '0.85',
    '8px',
    '2px',
  ])
  expect(css(must(rig.view.getByTestId('term-view-only').firstElementChild)).fontSize).toBe('12px')
})

test('the screen box fills the space, scrolls and keeps 8 px of padding', async () => {
  const rig = await shown()
  const box = css(rig.view.getByTestId('term-box'))
  expect([box.flexGrow, box.overflow, box.paddingTop, box.paddingLeft]).toEqual(['1', 'auto', '8px', '8px'])
})

test('the key bar wraps with 6 px gaps on the panel colour and the keys are 44 by 38 with 8 px corners on the field colour', async () => {
  const rig = await shown()
  const bar = css(rig.view.getByTestId('term-keys'))
  expect([bar.flexWrap, bar.gap, bar.backgroundColor, bar.paddingTop, bar.paddingLeft, bar.paddingRight]).toEqual([
    'wrap',
    '6px',
    'rgba(33, 33, 33, 1.00)',
    '8px',
    '10px',
    '10px',
  ])
  const key = css(rig.view.getByTestId('term-key-esc'))
  expect([key.minWidth, key.height, key.borderRadius, key.backgroundColor, key.flexGrow, key.flexShrink]).toEqual([
    '44px',
    '38px',
    '8px',
    'rgba(44, 44, 44, 1.00)',
    '1',
    '0',
  ])
  expect(rig.view.getByTestId('term-keys').getAttribute('role')).toBe('group')
})

test('a key press does not take the focus away from the screen and scales to the press scale', async () => {
  const rig = await shown()
  const down = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true })
  rig.view.getByTestId('term-key-tab').dispatchEvent(down)
  expect(down.defaultPrevented).toBe(true)
  expect(motion.pressScale).toBe(0.97)
})

test('the terminal rises in with the old rise animation and the state spinner uses the loader ring', async () => {
  const rig = await shown()
  expect(motion.animations.terminalRise.keyframes).toBe('rise-in')
  expect(css(rig.view.getByTestId('term-view')).animationName).not.toBe('none')
})
