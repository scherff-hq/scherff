import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { fitFont } from '../../src/terminal/xtermScreen'
import { CONV, flush, termRig, ulid } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const BOX = { width: 8, height: 17 }
const GRID = { cols: 80, rows: 24 }

test('the font shrinks to the width when the pane is narrow and never below the minimum', () => {
  expect(fitFont(500, undefined, BOX, GRID)).toBe(10)
  expect(fitFont(100, undefined, BOX, GRID)).toBe(9)
})

test('a roomy pane grows the font above the normal size, limited by width, height and the maximum', () => {
  expect(fitFont(1440, 789, BOX, GRID)).toBe(24)
  expect(fitFont(1440, 500, BOX, GRID)).toBe(16)
  expect(fitFont(1440, 100, BOX, GRID)).toBe(14)
  expect(fitFont(1440, undefined, BOX, GRID)).toBe(14)
  expect(fitFont(900, 789, BOX, GRID)).toBe(19)
})

test('an interactive terminal refits to the pane size on every size change, not only a view-only one', async () => {
  const rig = termRig({ width: 1440 })
  rig.open(ulid(CONV))
  await flush()
  const first = rig.screen().fitted.length
  act(() => {
    fireEvent(window, new window.Event('resize'))
  })
  expect(rig.screen().fitted.length).toBe(first + 1)
  expect(rig.screen().fitted.at(-1)).toEqual([0, 0])
  expect(rig.screen().reflows).toEqual([])
})

test('a burst of size observations refits once per frame', async () => {
  const callbacks: (() => void)[] = []
  const original = globalThis.ResizeObserver
  globalThis.ResizeObserver = class {
    constructor(callback: () => void) {
      callbacks.push(callback)
    }
    observe = (): undefined => undefined
    disconnect = (): undefined => undefined
    unobserve = (): undefined => undefined
  } as unknown as typeof ResizeObserver
  try {
    const rig = termRig({ width: 1440 })
    rig.open(ulid(CONV))
    await flush()
    const first = rig.screen().fitted.length
    act(() => {
      for (const run of callbacks) {
        run()
        run()
        run()
      }
    })
    await flush()
    expect(rig.screen().fitted.length).toBe(first + 1)
  } finally {
    globalThis.ResizeObserver = original
  }
})

test('the full screen toggle gives the keyboard back to the terminal both ways', async () => {
  const rig = termRig({ width: 1440 })
  rig.open(ulid(CONV))
  await flush()
  const opened = rig.screen().focused
  rig.click('term-expand')
  expect(rig.screen().focused).toBe(opened + 1)
  rig.click('term-expand')
  expect(rig.screen().focused).toBe(opened + 2)
})

test('a view-only terminal never takes the keyboard on the toggle', async () => {
  const rig = termRig({ width: 1440 })
  rig.reply.open = () => ({ body: { streamId: ulid(900), cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'x', readOnly: true } })
  rig.open(ulid(CONV))
  await flush()
  rig.click('term-expand')
  expect(rig.screen().focused).toBe(0)
})
