import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { motion } from '../../src/theme/motion'
import { tokens } from '../../src/theme/tokens'
import { fillColor } from '../../src/control/Usage'
import { must } from '../list/support'
import { controlRig, dashboard } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

test('the santral is a fixed layer over the panel and the dashboard rises in with the old rise animation', async () => {
  const rig = await controlRig()
  const layer = css(rig.one('santral'))
  expect([layer.position, layer.zIndex, layer.top, layer.left, layer.right, layer.bottom]).toEqual(['fixed', '40', '0px', '0px', '0px', '0px'])
  expect(motion.animations.controlRise.keyframes).toBe('rise-in')
  expect(css(rig.one('control')).animationName).not.toBe('none')
})

test('the sheet is a rounded centred card on wide screens and the whole screen on narrow ones', async () => {
  const wide = await controlRig({ width: 1280 })
  const card = css(wide.one('sheet'))
  expect([card.maxWidth, card.borderRadius]).toEqual(['1000px', '14px'])
  cleanup()
  const narrow = await controlRig({ width: 390 })
  const full = css(narrow.one('sheet'))
  expect([full.height, full.borderRadius, full.maxWidth]).toEqual(['100%', '0px', '100%'])
  expect(css(narrow.one('santral')).paddingTop).toBe('0px')
})

test('the quota dot is 10 px, warns in the warn colour and turns the error colour when critical', async () => {
  const rig = await controlRig({ open: false })
  const dot = css(rig.one('qdot'))
  expect([dot.width, dot.height, dot.position, dot.top, dot.right, dot.opacity]).toEqual(['10px', '10px', 'absolute', '6px', '6px', '1'])
  cleanup()
  const critical = await controlRig({ open: false, dashboard: dashboard({ quota: { claude: { level: 'critical', max: 97 } } }) })
  expect(css(critical.one('qdot')).backgroundColor).not.toBe(dot.backgroundColor)
  cleanup()
  const ok = await controlRig({ open: false, dashboard: dashboard({ quota: { claude: { level: 'ok', max: 4 } } }) })
  expect(css(ok.one('qdot')).opacity).toBe('0')
})

test('the usage fill mixes from the accent colour to the error colour by percent', () => {
  const channel = (hex: string, at: number): number => Number.parseInt(hex.slice(at, at + 2), 16)
  expect(fillColor(0)).toBe(`rgb(${[1, 3, 5].map((at) => channel(tokens.color.accent, at)).join(', ')})`)
  expect(fillColor(100)).toBe(`rgb(${[1, 3, 5].map((at) => channel(tokens.color.err, at)).join(', ')})`)
})

test('the usage bar fill width follows the percent and the track is 10 px high', async () => {
  const rig = await controlRig({ section: 'quota' })
  const bar = rig.by('account', 'id', 'a1')?.querySelector('[data-testid=usage-bar]')
  const fill = css(bar?.querySelector('[data-testid=usage-fill]'))
  expect(fill.width).toBe('42%')
  expect(css(bar?.querySelector('[data-testid=usage-fill]')?.parentElement).height).toBe('10px')
})

test('buttons press to the press scale and the open button uses the control transition', async () => {
  const rig = await controlRig()
  expect(motion.pressScale).toBe(0.97)
  expect(css(rig.one('ctl-new')).borderRadius).toBe('18px')
  expect(css(rig.one('ctl-open')).width).toBe('40px')
})
