import { expect, test } from 'bun:test'
import { shifted } from '../../src/chat/shifted'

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
