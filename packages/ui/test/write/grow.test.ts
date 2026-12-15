import { expect, test } from 'bun:test'
import { FIELD_MIN_HEIGHT, grown } from '../../src/write/grow'

test('the field stays at its one line height for the first and the smallest content height it sees', () => {
  const first = grown(undefined, 22, 300)
  expect(first).toEqual({ baseline: 22, height: FIELD_MIN_HEIGHT })
  expect(grown(first, 22, 300).height).toBe(FIELD_MIN_HEIGHT)
})

test('the field grows by the extra content height and shrinks back when the text gets shorter', () => {
  const one = grown(undefined, 40, 300)
  const three = grown(one, 40 + 43.2, 300)
  expect(three.height).toBeCloseTo(FIELD_MIN_HEIGHT + 43.2)
  expect(grown(three, 40, 300).height).toBe(FIELD_MIN_HEIGHT)
})

test('the field stops at the maximum height so the text scrolls inside it', () => {
  const one = grown(undefined, 22, 160)
  expect(grown(one, 600, 160).height).toBe(160)
})
