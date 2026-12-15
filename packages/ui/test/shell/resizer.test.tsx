import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { applyFrame } from '@scherff/client'
import { bootApp, bootPayload, flush } from '../support'
import type { Booted } from '../support'

interface Rig extends Booted {
  sent: unknown[]
  bar: () => HTMLElement
  side: () => HTMLElement
  width: () => string
}

async function setup(sidebarWidth?: number, viewport = 1024): Promise<Rig> {
  const sent: unknown[] = []
  const booted = bootApp(
    (fake) => {
      fake.on('GET', 'boot', () => ({
        body: bootPayload({ prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(sidebarWidth === undefined ? {} : { sidebarWidth }) } }),
      }))
      fake.on('POST', 'prefs', (call) => {
        sent.push(call.body)
        const width = (call.body as { sidebarWidth: number | null }).sidebarWidth
        return { body: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(width === null ? {} : { sidebarWidth: width }) } }
      })
    },
    { width: viewport },
  )
  await flush()
  const { view } = booted
  return {
    ...booted,
    sent,
    bar: () => view.getByTestId('resizer'),
    side: () => view.getByTestId('side'),
    width: () => view.getByTestId('side').style.width,
  }
}

function drag(bar: HTMLElement, from: number, to: number): void {
  fireEvent.pointerDown(bar, { button: 0, clientX: from, pointerId: 1 })
  fireEvent.pointerMove(bar, { clientX: to, pointerId: 1 })
  fireEvent.pointerUp(bar, { clientX: to, pointerId: 1 })
}

test('a stored width is applied on mount', async () => {
  const r = await setup(400)
  expect(r.width()).toBe('376px')
})

test('without a stored width the default stays in charge', async () => {
  const r = await setup()
  expect(r.width()).toBe('320px')
})

test('dragging the bar resizes live and saves the width in the prefs', async () => {
  const r = await setup()
  fireEvent.pointerDown(r.bar(), { button: 0, clientX: 344, pointerId: 1 })
  fireEvent.pointerMove(r.bar(), { clientX: 420, pointerId: 1 })
  expect(r.width()).toBe('396px')
  expect(document.body.classList.contains('resizing')).toBe(true)
  expect(r.sent).toEqual([])
  fireEvent.pointerUp(r.bar(), { clientX: 420, pointerId: 1 })
  await flush()
  expect(document.body.classList.contains('resizing')).toBe(false)
  expect(r.sent).toEqual([{ sidebarWidth: 420 }])
  expect(r.session().state.prefs.sidebarWidth).toBe(420)
})

test('the width is clamped between the minimum and half the window', async () => {
  const r = await setup()
  drag(r.bar(), 344, 200)
  await flush()
  expect(r.sent.at(-1)).toEqual({ sidebarWidth: 264 })
  drag(r.bar(), 344, 5000)
  await flush()
  expect(r.sent.at(-1)).toEqual({ sidebarWidth: 512 })
})

test('only the primary button starts a drag', async () => {
  const r = await setup()
  fireEvent.pointerDown(r.bar(), { button: 2, clientX: 344, pointerId: 1 })
  fireEvent.pointerMove(r.bar(), { clientX: 420, pointerId: 1 })
  fireEvent.pointerUp(r.bar(), { clientX: 420, pointerId: 1 })
  await flush()
  expect(r.sent).toEqual([])
  expect(r.width()).toBe('320px')
})

test('a double click resets the width to the default', async () => {
  const r = await setup(400)
  fireEvent.doubleClick(r.bar())
  await flush()
  expect(r.sent).toEqual([{ sidebarWidth: null }])
  expect(r.width()).toBe('320px')
})

test('a width pushed by another tab is applied', async () => {
  const r = await setup()
  const state = r.session().state
  await flush()
  const { act } = await import('react')
  act(() => {
    applyFrame(state, { kind: 'prefs', prefs: { ...state.prefs, sidebarWidth: 380 } })
  })
  expect(r.width()).toBe('356px')
})

test('a failed save toasts and leaves the stored width in charge', async () => {
  const r = await setup(400)
  r.fake.on('POST', 'prefs', () => ({ status: 500, body: { code: 'bad_request' } }))
  drag(r.bar(), 400, 450)
  await flush()
  expect(r.view.getAllByTestId('toast').length).toBe(1)
  expect(r.width()).toBe('376px')
})

test('the resizer is hidden on narrow screens', async () => {
  const r = await setup(undefined, 720)
  expect(r.view.queryByTestId('resizer')).toBeNull()
  expect(r.side().style.width).not.toBe('320px')
})

test('dragging under 180 px collapses the sidebar to the rail width and marks it as a rail', async () => {
  const r = await setup()
  drag(r.bar(), 344, 120)
  await flush()
  expect(r.sent.at(-1)).toEqual({ sidebarWidth: 96 })
  expect(r.width()).toBe('72px')
  expect(r.session().state.prefs.sidebarWidth).toBe(96)
})

test('a stored rail width starts as a rail and a double click leaves it', async () => {
  const r = await setup(96)
  expect(r.width()).toBe('72px')
  fireEvent.doubleClick(r.bar())
  await flush()
  expect(r.width()).toBe('320px')
})

test('the rail hides the text parts of the list and lets the sidebar be narrower than the minimum', async () => {
  const { sideWidth } = await import('../../src/shell/sidebar')
  expect(sideWidth(96, 1280)).toEqual({ width: 72, rail: true })
  expect(sideWidth(264, 1280).width).toBe(240)
  expect(sideWidth(undefined, 1280).rail).toBe(false)
})
