import { expect, test } from 'bun:test'
import { motion } from '../../src/theme/motion'
import { must } from '../list/support'
import { openAt, opened, picture, image, surface } from './support'

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

async function shown() {
  const rig = await opened([picture(1), picture(2)])
  await openAt(rig, 0)
  return rig
}

test('the viewer is a fixed full screen layer above the chat on a 90 percent black backdrop that cannot scroll or touch pan', async () => {
  const rig = await shown()
  const layer = css(rig.view.getByTestId('viewer'))
  expect([layer.position, layer.zIndex, layer.top, layer.left, layer.right, layer.bottom]).toEqual(['fixed', '50', '0px', '0px', '0px', '0px'])
  const back = css(surface(rig))
  expect([back.backgroundColor, back.overflow, back.touchAction]).toEqual(['rgba(0, 0, 0, 0.9)', 'hidden', 'none'])
  const img = css(image(rig))
  expect([img.position, img.transformOrigin, img.willChange, img.maxWidth]).toEqual(['absolute', '0 0', 'transform', 'none'])
})

test('the top bar is 56 px with 20 px left and 12 px right padding and shows the name in bold and the sender line at 13 px', async () => {
  const rig = await shown()
  const bar = css(rig.view.getByTestId('viewer-bar'))
  expect([bar.height, bar.paddingLeft, bar.paddingRight, bar.justifyContent, bar.alignItems, bar.gap]).toEqual([
    '56px',
    '20px',
    '12px',
    'space-between',
    'center',
    '12px',
  ])
  expect(bar.backgroundImage).toBe('linear-gradient(rgba(0, 0, 0, 0.5), transparent)')
  const name = css(rig.view.getByTestId('viewer-name'))
  expect([name.color, name.fontWeight]).toEqual(['rgba(255, 255, 255, 1.00)', '600'])
  const sub = css(rig.view.getByTestId('viewer-sub'))
  expect([sub.fontSize, sub.color]).toEqual(['13px', 'rgba(255, 255, 255, 0.70)'])
})

test('the bar buttons are 40 px round and the arrows are 44 px on a translucent black disc, 24 px from the edge on a wide screen', async () => {
  const rig = await shown()
  for (const id of ['viewer-close', 'viewer-download']) {
    const button = css(rig.view.getByTestId(id))
    expect([button.width, button.height, button.borderRadius]).toEqual(['40px', '40px', '20px'])
  }
  const next = css(rig.view.getByTestId('viewer-next'))
  expect([next.width, next.height, next.backgroundColor, next.top, next.right, next.marginTop, next.position]).toEqual([
    '44px',
    '44px',
    'rgba(0, 0, 0, 0.35)',
    '50%',
    '24px',
    '-20px',
    'absolute',
  ])
  const icon = must(rig.view.getByTestId('viewer-close').querySelector('svg'))
  expect([icon.getAttribute('width'), must(icon.querySelector('path')).getAttribute('stroke-width')]).toEqual(['24', '1.7'])
})

test('the fade and the grow use the documented durations', () => {
  expect(motion.animations.viewerFade).toMatchObject({ keyframes: 'fade-in', duration: motion.med })
  expect(motion.viewerOpen).toEqual({ duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
})
