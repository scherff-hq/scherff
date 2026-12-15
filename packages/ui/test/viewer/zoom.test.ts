import { expect, test } from 'bun:test'
import { MAX_ZOOM, clampPan, fitBox, flipTransform, transformOf, zoomAt } from '../../src/viewer/zoom'

const VIEW = { w: 1200, h: 800 }

test('a wide picture is fitted inside the margins and centred', () => {
  const box = fitBox({ w: 2000, h: 1000 }, VIEW)
  expect(box.w).toBe(1008)
  expect(box.h).toBe(504)
  expect(box.x).toBe(96)
  expect(box.y).toBe(172)
})

test('a small picture is never scaled up and a narrow screen drops the side margins', () => {
  expect(fitBox({ w: 100, h: 50 }, VIEW)).toEqual({ x: 550, y: 399, w: 100, h: 50 })
  const phone = fitBox({ w: 2000, h: 1000 }, { w: 400, h: 800 })
  expect(phone.w).toBe(400)
  expect(phone.x).toBe(0)
})

test('zooming keeps the picture point under the pointer still', () => {
  const fit = fitBox({ w: 2000, h: 1000 }, VIEW)
  const base = { z: 1, tx: 0, ty: 0 }
  const at = { x: 300, y: 300 }
  const next = zoomAt(fit, base, VIEW, at, 3)
  expect(next.z).toBe(3)
  const before = { x: (at.x - fit.x - base.tx) / base.z, y: (at.y - fit.y - base.ty) / base.z }
  const after = { x: (at.x - fit.x - next.tx) / next.z, y: (at.y - fit.y - next.ty) / next.z }
  expect(after.x).toBeCloseTo(before.x, 6)
  expect(after.y).toBeCloseTo(before.y, 6)
})

test('zoom is limited between fit and the maximum', () => {
  const fit = fitBox({ w: 2000, h: 1000 }, VIEW)
  const centre = { x: 600, y: 400 }
  expect(zoomAt(fit, { z: 1, tx: 0, ty: 0 }, VIEW, centre, 100).z).toBe(MAX_ZOOM)
  expect(zoomAt(fit, { z: 2, tx: 0, ty: 0 }, VIEW, centre, 0.2).z).toBe(1)
})

test('panning cannot drag the zoomed picture past the screen edges and a small picture stays centred', () => {
  const fit = fitBox({ w: 2000, h: 1000 }, VIEW)
  const far = clampPan(fit, { z: 2, tx: 9999, ty: 9999 }, VIEW)
  expect(fit.x + far.tx).toBe(0)
  expect(fit.y + far.ty).toBe(0)
  const other = clampPan(fit, { z: 2, tx: -9999, ty: -9999 }, VIEW)
  expect(fit.x + other.tx + fit.w * 2).toBe(VIEW.w)
  expect(clampPan(fit, { z: 1, tx: 40, ty: 40 }, VIEW)).toEqual({ z: 1, tx: 0, ty: 0 })
})

test('the open animation starts from the thumbnail rectangle', () => {
  const fit = { x: 100, y: 100, w: 400, h: 200 }
  expect(flipTransform({ x: 0, y: 50, w: 100, h: 50 }, fit)).toBe('translate(-100px, -50px) scale(0.25, 0.25)')
  expect(transformOf({ z: 2, tx: 5, ty: -6 })).toBe('translate(5px, -6px) scale(2)')
})
