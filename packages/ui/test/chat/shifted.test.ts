import { expect, test } from 'bun:test'
import { keptOffset, shifted } from '../../src/chat/shifted'

test('a viewport that shrinks keeps the top of the list where it was', () => {
  expect(shifted(674, 653, 0)).toBe(21)
  expect(shifted(653, 631, 21)).toBe(43)
})

test('a viewport that grows gives the offset back and never goes below zero', () => {
  expect(shifted(400, 450, 80)).toBe(30)
  expect(shifted(400, 500, 20)).toBe(0)
})

test('an unchanged or unknown viewport asks for no shift', () => {
  expect(shifted(500, 500, 40)).toBeUndefined()
  expect(shifted(0, 500, 40)).toBeUndefined()
})

test('a resized pane stays at the newest message, and keeps its place when scrolled back', () => {
  const pane = { before: 800, next: 400, scrollTop: 30, offset: 28, paneResized: true }
  expect(keptOffset(pane)).toBe(0)
  expect(keptOffset({ ...pane, next: 800, scrollTop: 550 })).toBe(0)
  expect(keptOffset({ ...pane, scrollTop: 900, offset: 900 })).toBe(1300)
})

test('a growing message box in an unchanged pane keeps the top of the list, and an unmeasured list is left alone', () => {
  expect(keptOffset({ before: 400, next: 380, scrollTop: 0, offset: 0, paneResized: false })).toBe(20)
  expect(keptOffset({ before: 0, next: 380, scrollTop: 0, offset: 0, paneResized: true })).toBeUndefined()
})
