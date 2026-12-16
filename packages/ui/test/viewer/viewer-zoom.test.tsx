import { expect, test } from 'bun:test'
import { click, flush, image, openAt, opened, picture, pointer, shiftOf, surface, tap, viewer, wheel, zoomOf } from './support'
import type { Rig } from './support'

async function shown(): Promise<Rig> {
  const rig = await opened([picture(1), picture(2)])
  await openAt(rig, 0)
  return rig
}

test('the picture is placed at its fitted size and starts unzoomed', async () => {
  const rig = await shown()
  const img = image(rig)
  expect(img.style.width).toBe('800px')
  expect(img.style.height).toBe('600px')
  expect(zoomOf(img)).toBe(1)
})

test('ctrl wheel and pinch style wheel zoom in, and zooming out stops at the fitted size', async () => {
  const rig = await shown()
  const event = wheel(surface(rig), { ctrlKey: true, deltaY: -100 })
  expect(event.defaultPrevented).toBe(true)
  expect(zoomOf(image(rig))).toBeCloseTo(Math.E, 3)
  expect(surface(rig).getAttribute('data-zoomed')).toBe('true')
  wheel(surface(rig), { ctrlKey: true, deltaY: 1000 })
  expect(zoomOf(image(rig))).toBe(1)
  expect(surface(rig).getAttribute('data-zoomed')).toBe('false')
})

test('a mouse wheel notch zooms', async () => {
  const rig = await shown()
  wheel(surface(rig), { deltaY: -100 })
  expect(zoomOf(image(rig))).toBeGreaterThan(1)
})

test('a double tap zooms in and a second double tap resets', async () => {
  const rig = await shown()
  const img = image(rig)
  tap(img, 640, 400)
  expect(zoomOf(img)).toBe(1)
  tap(img, 640, 400)
  expect(zoomOf(img)).toBe(2)
  tap(img, 640, 400)
  tap(img, 640, 400)
  expect(zoomOf(img)).toBe(1)
})

test('dragging pans only while zoomed', async () => {
  const rig = await shown()
  const img = image(rig)
  pointer('pointerdown', img, { clientX: 500, clientY: 400 })
  pointer('pointermove', img, { clientX: 450, clientY: 380 })
  pointer('pointerup', img, { clientX: 450, clientY: 380 })
  expect(shiftOf(img)).toEqual({ x: 0, y: 0 })
  wheel(surface(rig), { ctrlKey: true, deltaY: -100 })
  const before = shiftOf(img)
  pointer('pointerdown', img, { clientX: 500, clientY: 400 })
  pointer('pointermove', img, { clientX: 450, clientY: 380 })
  pointer('pointerup', img, { clientX: 450, clientY: 380 })
  const after = shiftOf(img)
  expect(after.x).toBe(before.x - 50)
  expect(after.y).toBe(before.y - 20)
})

test('two fingers spreading apart zoom in', async () => {
  const rig = await shown()
  const img = image(rig)
  pointer('pointerdown', img, { pointerId: 1, clientX: 540, clientY: 400 })
  pointer('pointerdown', img, { pointerId: 2, clientX: 640, clientY: 400 })
  pointer('pointermove', surface(rig), { pointerId: 2, clientX: 740, clientY: 400 })
  expect(zoomOf(img)).toBeCloseTo(2, 5)
})

test('stepping to another picture starts it unzoomed', async () => {
  const rig = await shown()
  wheel(surface(rig), { ctrlKey: true, deltaY: -100 })
  click(rig.view.getByTestId('viewer-next'))
  await flush()
  expect(zoomOf(image(rig))).toBe(1)
})

test('a drag that ends on the backdrop does not close the viewer but a plain click on it does', async () => {
  const rig = await shown()
  const img = image(rig)
  wheel(surface(rig), { ctrlKey: true, deltaY: -100 })
  pointer('pointerdown', surface(rig), { clientX: 5, clientY: 5 })
  pointer('pointermove', surface(rig), { clientX: 60, clientY: 60 })
  pointer('pointerup', surface(rig), { clientX: 60, clientY: 60 })
  click(surface(rig))
  expect(viewer(rig)).not.toBeNull()
  pointer('pointerdown', surface(rig), { clientX: 5, clientY: 5 })
  pointer('pointerup', surface(rig), { clientX: 5, clientY: 5 })
  click(surface(rig))
  expect(viewer(rig)).toBeNull()
  expect(img.isConnected).toBe(false)
})

interface Stubbed {
  animate?: unknown
}

test('the picture grows from its thumbnail and reduced motion turns that off', async () => {
  const rig = await opened([picture(1)])
  const thumb = rig.view.getByTestId('file-image').firstElementChild as HTMLElement
  thumb.getBoundingClientRect = () => ({ left: 10, top: 20, right: 60, bottom: 45, width: 50, height: 25, x: 10, y: 20 }) as DOMRect
  const calls: { keyframes: Keyframe[]; options: KeyframeAnimationOptions }[] = []
  const proto = window.HTMLElement.prototype as unknown as Stubbed
  const realAnimate = proto.animate
  const realMedia: unknown = Reflect.get(window, 'matchMedia')
  proto.animate = (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
    calls.push({ keyframes, options })
    return { cancel: () => undefined }
  }
  try {
    await openAt(rig, 0)
    const flip = calls.find((call) => typeof call.keyframes[0]?.transform === 'string')
    expect(flip?.keyframes[0]?.transform).toMatch(/^translate\(.*\) scale\(.*\)$/)
    expect(flip?.options.duration).toBe(240)
    expect(flip?.options.easing).toBe('cubic-bezier(0.2, 0.8, 0.2, 1)')
    expect(Object.keys(flip?.keyframes[0] ?? {}).every((key) => ['transform', 'transformOrigin', 'offset'].includes(key))).toBe(true)
    click(rig.view.getByTestId('viewer-close'))
    calls.length = 0
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce') })) as never
    await openAt(rig, 0)
    expect(calls.length).toBe(0)
  } finally {
    proto.animate = realAnimate
    Reflect.set(window, 'matchMedia', realMedia)
  }
})
