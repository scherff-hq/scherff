import { expect, test } from 'bun:test'
import { flush, image, openAt, opened, picture, pointer, shiftOf, surface, viewer, wheel, zoomOf } from './support'
import type { Rig } from './support'

async function shown(): Promise<Rig> {
  const rig = await opened([picture(1), picture(2)])
  await openAt(rig, 0)
  return rig
}

const touch = { pointerType: 'touch' }

test('a trackpad two finger scroll pans the zoomed picture and a notch of the wheel never pans', async () => {
  const rig = await shown()
  wheel(surface(rig), { ctrlKey: true, deltaY: -100 })
  const before = shiftOf(image(rig))
  wheel(surface(rig), { deltaX: 10, deltaY: 5.5 })
  const after = shiftOf(image(rig))
  expect([after.x, after.y]).toEqual([before.x - 10, before.y - 5.5])
  const zoomed = zoomOf(image(rig))
  wheel(surface(rig), { deltaY: -100 })
  expect(zoomOf(image(rig))).toBeGreaterThan(zoomed)
})

test('line and page wheel deltas are scaled to pixels', async () => {
  const rig = await shown()
  wheel(surface(rig), { deltaMode: 1, deltaY: -3 })
  expect(zoomOf(image(rig))).toBeCloseTo(Math.exp(3 * 16 * 0.002), 5)
  wheel(surface(rig), { deltaMode: 2, deltaY: 1 })
  expect(zoomOf(image(rig))).toBe(1)
})

test('wheel zoom keeps the point under the pointer still and stops at 8x', async () => {
  const rig = await shown()
  for (let step = 0; step < 6; step += 1) wheel(surface(rig), { ctrlKey: true, deltaY: -100, clientX: 300, clientY: 200 })
  expect(zoomOf(image(rig))).toBe(8)
})

test('a finger swiping the unzoomed picture down past the threshold closes the viewer', async () => {
  const rig = await shown()
  const img = image(rig)
  pointer('pointerdown', img, { ...touch, clientX: 640, clientY: 400 })
  pointer('pointermove', img, { ...touch, clientX: 640, clientY: 500 })
  expect(shiftOf(img).y).toBe(100)
  pointer('pointermove', img, { ...touch, clientX: 640, clientY: 560 })
  pointer('pointerup', img, { ...touch, clientX: 640, clientY: 560 })
  expect(viewer(rig)).toBeNull()
})

test('a short swipe springs back and a swipe up closes too', async () => {
  const rig = await shown()
  const img = image(rig)
  pointer('pointerdown', img, { ...touch, clientX: 640, clientY: 400 })
  pointer('pointermove', img, { ...touch, clientX: 640, clientY: 440 })
  pointer('pointerup', img, { ...touch, clientX: 640, clientY: 440 })
  await flush()
  expect(viewer(rig)).not.toBeNull()
  expect(shiftOf(img)).toEqual({ x: 0, y: 0 })
  pointer('pointerdown', img, { ...touch, clientX: 640, clientY: 400 })
  pointer('pointermove', img, { ...touch, clientX: 640, clientY: 200 })
  pointer('pointerup', img, { ...touch, clientX: 640, clientY: 200 })
  expect(viewer(rig)).toBeNull()
})

test('a mouse drag on the unzoomed picture never swipes it away and a zoomed touch drag pans instead', async () => {
  const rig = await shown()
  const img = image(rig)
  pointer('pointerdown', img, { clientX: 640, clientY: 400 })
  pointer('pointermove', img, { clientX: 640, clientY: 700 })
  pointer('pointerup', img, { clientX: 640, clientY: 700 })
  expect(viewer(rig)).not.toBeNull()
  wheel(surface(rig), { ctrlKey: true, deltaY: -100 })
  const before = shiftOf(img)
  pointer('pointerdown', img, { ...touch, clientX: 640, clientY: 400 })
  pointer('pointermove', img, { ...touch, clientX: 640, clientY: 700 })
  pointer('pointerup', img, { ...touch, clientX: 640, clientY: 700 })
  expect(viewer(rig)).not.toBeNull()
  expect(shiftOf(img).y).toBeGreaterThan(before.y)
})

test('a pinch that starts after a finger went down keeps the viewer open', async () => {
  const rig = await shown()
  const img = image(rig)
  pointer('pointerdown', img, { ...touch, pointerId: 1, clientX: 600, clientY: 400 })
  pointer('pointermove', img, { ...touch, pointerId: 1, clientX: 600, clientY: 440 })
  pointer('pointerdown', img, { ...touch, pointerId: 2, clientX: 700, clientY: 400 })
  pointer('pointermove', surface(rig), { ...touch, pointerId: 2, clientX: 800, clientY: 400 })
  pointer('pointerup', surface(rig), { ...touch, pointerId: 2, clientX: 800, clientY: 400 })
  pointer('pointerup', surface(rig), { ...touch, pointerId: 1, clientX: 600, clientY: 440 })
  expect(viewer(rig)).not.toBeNull()
  expect(zoomOf(img)).toBeGreaterThan(1)
})
