import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { act, image, openAt, opened, picture, surface, wheel, zoomOf } from './support'
import type { Rig } from './support'

async function shown(): Promise<Rig> {
  const rig = await opened([picture(1), picture(2)])
  await openAt(rig, 0)
  return rig
}

function loaded(img: HTMLImageElement, w: number, h: number): void {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: w })
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: h })
  act(() => {
    fireEvent.load(img)
  })
}

const box = (img: HTMLElement): number[] => [img.style.left, img.style.top, img.style.width, img.style.height].map((value) => Number.parseFloat(value))

test('the picture is placed from the thumbnail size or 800 by 600 until the real size loads, then fitted again', async () => {
  const rig = await shown()
  const img = image(rig)
  expect(box(img)).toEqual([240, 124, 800, 600])
  loaded(img, 2000, 1000)
  expect(box(img)).toEqual([96, 152, 1088, 544])
  expect(img.style.transform).toBe('translate(0px, 0px) scale(1)')
})

test('a large picture keeps 96 px at the sides, 64 above and 16 below on a wide screen', async () => {
  const rig = await shown()
  loaded(image(rig), 4000, 4000)
  const [left, top, width, height] = box(image(rig))
  expect([left, top, width, height]).toEqual([280, 64, 720, 720])
})

test('resizing the window fits the picture again and drops the zoom', async () => {
  const rig = await shown()
  loaded(image(rig), 2000, 1000)
  const real = [window.innerWidth, window.innerHeight] as const
  try {
    wheel(surface(rig), { ctrlKey: true, deltaY: -100 })
    expect(zoomOf(image(rig))).toBeGreaterThan(1)
    ;(window as unknown as Record<string, number>).innerWidth = 700
    ;(window as unknown as Record<string, number>).innerHeight = 500
    act(() => {
      window.dispatchEvent(new window.Event('resize'))
    })
    expect(box(image(rig))).toEqual([0, 99, 700, 350])
    expect(zoomOf(image(rig))).toBe(1)
  } finally {
    ;(window as unknown as Record<string, number>).innerWidth = real[0]
    ;(window as unknown as Record<string, number>).innerHeight = real[1]
  }
})

test('the surface is marked zoomed only above the fitted size', async () => {
  const rig = await shown()
  expect(surface(rig).getAttribute('data-zoomed')).toBe('false')
  expect(image(rig).style.cursor).toBe('zoom-in')
})

test('the viewer bar starts below the status bar and the arrows clear the side navigation bar', async () => {
  const rig = await opened([picture(1), picture(2)], { top: 30, left: 14, right: 26, bottom: 0 })
  await openAt(rig, 0)
  const bar = getComputedStyle(rig.view.getByTestId('viewer-bar'))
  expect([bar.height, bar.paddingTop, bar.paddingLeft, bar.paddingRight]).toEqual(['86px', '30px', '34px', '38px'])
  const next = rig.view.getByTestId('viewer-next')
  expect(getComputedStyle(next).right).toBe('50px')
})
