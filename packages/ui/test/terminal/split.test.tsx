import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent, renderHook } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { installDom } from '../dom'
import { DOCK_KEY, useDock } from '../../src/terminal/dock'
import type { KeyValue } from '../../src/host'
import { tokens } from '../../src/theme/tokens'
import { must } from '../list/support'
import { flush, termRig, ulid, CONV } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

function memory(initial?: string): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>(initial === undefined ? [] : [[DOCK_KEY, initial]])
  return {
    data,
    get: (key) => Promise.resolve(data.get(key) ?? null),
    set: (key, value) => Promise.resolve(void data.set(key, value)),
    remove: (key) => Promise.resolve(void data.delete(key)),
    keys: () => Promise.resolve([...data.keys()]),
  }
}

test('a wide screen docks the terminal on the right with a divider and leaves the chat visible', async () => {
  const rig = termRig({ width: 1440 })
  rig.open(ulid(CONV))
  await flush()
  const layer = css(rig.view.getByTestId('term'))
  expect([layer.position, layer.width]).toEqual(['relative', '720px'])
  expect(rig.view.queryByTestId('term-divider')).not.toBeNull()
  expect(rig.view.queryByTestId('term-expand')).not.toBeNull()
})

test('the full screen toggle lifts the pane over the chat and a second press docks it again', async () => {
  const rig = termRig({ width: 1440 })
  rig.open(ulid(CONV))
  await flush()
  rig.click('term-expand')
  expect(css(rig.view.getByTestId('term')).position).toBe('fixed')
  expect(rig.view.queryByTestId('term-divider')).toBeNull()
  expect(rig.view.getByTestId('term-expand').getAttribute('aria-label')).toBe('Exit full screen')
  rig.click('term-expand')
  expect(css(rig.view.getByTestId('term')).position).toBe('relative')
  expect(rig.screens).toHaveLength(1)
})

test('a narrow screen keeps the terminal full screen with no divider, toggle or pop out', async () => {
  const popped: string[] = []
  const rig = termRig({ width: 390, host: { popOut: (id) => popped.push(id) > 0 } })
  rig.open(ulid(CONV))
  await flush()
  expect(css(rig.view.getByTestId('term')).position).toBe('fixed')
  expect(rig.view.queryByTestId('term-divider')).toBeNull()
  expect(rig.view.queryByTestId('term-expand')).toBeNull()
  expect(rig.view.queryByTestId('term-popout')).toBeNull()
})

test('a phone app never docks even on a wide window', async () => {
  const rig = termRig({ width: 1440, host: { platform: 'android' } })
  rig.open(ulid(CONV))
  await flush()
  expect(css(rig.view.getByTestId('term')).position).toBe('fixed')
  expect(rig.view.queryByTestId('term-popout')).toBeNull()
})

test('pop out hands the session to the host and closes the pane', async () => {
  const popped: string[] = []
  const rig = termRig({ width: 1440, host: { popOut: (id) => popped.push(id) > 0 } })
  rig.open(ulid(CONV))
  await flush()
  rig.click('term-popout')
  expect(popped).toEqual([ulid(CONV)])
  expect(rig.session.terminal.current()).toBeUndefined()
})

test('a blocked pop out keeps the pane open', async () => {
  const rig = termRig({ width: 1440, host: { popOut: () => false } })
  rig.open(ulid(CONV))
  await flush()
  rig.click('term-popout')
  expect(rig.session.terminal.current()).toBe(ulid(CONV))
  expect(rig.view.queryByTestId('term-view')).not.toBeNull()
})

test('without a host pop out the button is not offered', async () => {
  const rig = termRig({ width: 1440 })
  rig.open(ulid(CONV))
  await flush()
  expect(rig.view.queryByTestId('term-popout')).toBeNull()
})

test('the divider drag sets the width, keeps both sides above their minimum and saves it when released', async () => {
  installDom()
  const storage = memory()
  const { result } = renderHook(() => useDock(storage, 1440))
  expect(result.current.width).toBe(720)
  act(() => {
    result.current.begin()
  })
  expect(result.current.resizing).toBe(true)
  act(() => {
    result.current.move(864)
  })
  expect(result.current.width).toBe(576)
  act(() => {
    result.current.move(0)
  })
  expect(result.current.width).toBe(1440 - tokens.size.termMainMin)
  act(() => {
    result.current.move(1400)
  })
  expect(result.current.width).toBe(tokens.size.termMin)
  act(() => {
    result.current.move(864)
    result.current.end()
  })
  await flush()
  expect(Number(storage.data.get(DOCK_KEY))).toBeCloseTo(0.4, 5)
  expect(result.current.resizing).toBe(false)
})

test('the saved share comes back after a reload and a double click resets it to half', async () => {
  installDom()
  const storage = memory('0.4')
  const { result } = renderHook(() => useDock(storage, 1440))
  await act(async () => {
    await flush()
  })
  expect(result.current.width).toBe(576)
  act(() => {
    result.current.reset()
  })
  expect(result.current.width).toBe(720)
  await flush()
  expect(storage.data.has(DOCK_KEY)).toBe(false)
})

test('a stored value that is not a share is ignored', async () => {
  installDom()
  const storage = memory('nonsense')
  const { result } = renderHook(() => useDock(storage, 1000))
  await act(async () => {
    await flush()
  })
  expect(result.current.width).toBe(500)
})

test('dragging the divider with the pointer resizes the pane and a double click resets it', async () => {
  installDom()
  const rig = termRig({ width: 1440 })
  rig.open(ulid(CONV))
  await flush()
  const divider = rig.view.getByTestId('term-divider')
  Object.assign(divider, { setPointerCapture: () => undefined })
  act(() => {
    fireEvent.pointerDown(divider, { button: 0, pointerId: 1, clientX: 720 })
  })
  act(() => {
    fireEvent.pointerMove(divider, { pointerId: 1, clientX: 864 })
  })
  expect(css(rig.view.getByTestId('term')).width).toBe('576px')
  act(() => {
    fireEvent.pointerUp(divider, { pointerId: 1 })
  })
  await flush()
  expect(await rig.session.host.storage.get(DOCK_KEY)).not.toBeNull()
  act(() => {
    fireEvent.doubleClick(divider)
  })
  expect(css(rig.view.getByTestId('term')).width).toBe('720px')
})

test('a drag cut short by full screen ends the resize so the page stays selectable when the pane docks again', async () => {
  installDom()
  const rig = termRig({ width: 1440 })
  rig.open(ulid(CONV))
  await flush()
  const divider = rig.view.getByTestId('term-divider')
  Object.assign(divider, { setPointerCapture: () => undefined })
  act(() => {
    fireEvent.pointerDown(divider, { button: 0, pointerId: 1, clientX: 720 })
  })
  expect(document.body.classList.contains('resizing')).toBe(true)
  rig.click('term-expand')
  rig.click('term-expand')
  expect(rig.view.queryByTestId('term-divider')).not.toBeNull()
  expect(document.body.classList.contains('resizing')).toBe(false)
})
