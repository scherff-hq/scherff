import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { fitFont } from '../../src/terminal/xtermScreen'
import { installDom } from '../dom'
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
  expect(fitFont(1440, 500, BOX, GRID)).toBe(15)
  expect(fitFont(1440, 100, BOX, GRID)).toBe(14)
  expect(fitFont(1440, undefined, BOX, GRID)).toBe(14)
  expect(fitFont(900, 789, BOX, GRID)).toBe(18)
})

test('a grown font leaves room for a scrollbar so the pane never flips between two sizes', () => {
  const scrollbar = 17
  for (let width = 400; width <= 1600; width += 7) {
    for (let height = 300; height <= 900; height += 11) {
      const font = fitFont(width, height, BOX, GRID)
      expect(fitFont(width, height, BOX, GRID)).toBe(font)
      if (font <= 14) continue
      expect((BOX.width * GRID.cols * font) / 14).toBeLessThanOrEqual(width - scrollbar - 16)
      expect((BOX.height * GRID.rows * font) / 14).toBeLessThanOrEqual(height - scrollbar - 16)
    }
  }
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

function withCoarsePointer(run: () => Promise<void>): Promise<void> {
  installDom()
  const real = window.matchMedia.bind(window)
  window.matchMedia = ((query: string) => ({
    matches: query.includes('coarse'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia
  return run().finally(() => {
    window.matchMedia = real
  })
}

test('on a touch device the full screen toggle does not pop the keyboard unless the terminal had focus', () =>
  withCoarsePointer(async () => {
    const rig = termRig({ width: 1440 })
    rig.open(ulid(CONV))
    await flush()
    const opened = rig.screen().focused
    rig.click('term-expand')
    expect(rig.screen().focused).toBe(opened)
    const held = document.createElement('div')
    held.className = 'xterm'
    document.querySelector('[data-testid="term-screen"]')?.appendChild(held)
    act(() => {
      held.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }))
    })
    rig.click('term-expand')
    expect(rig.screen().focused).toBe(opened + 1)
  }))

test('a view-only terminal never takes the keyboard on the toggle', async () => {
  const rig = termRig({ width: 1440 })
  rig.reply.open = () => ({ body: { streamId: ulid(900), cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'x', readOnly: true } })
  rig.open(ulid(CONV))
  await flush()
  rig.click('term-expand')
  expect(rig.screen().focused).toBe(0)
})
