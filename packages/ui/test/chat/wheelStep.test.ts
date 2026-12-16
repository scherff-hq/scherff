import { expect, test } from 'bun:test'
import { wheelStep } from '../../src/chat/wheelStep'

const base = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, page: 600 }

test('wheel down moves the inverted list toward the newest messages and wheel up toward the older ones', () => {
  expect(wheelStep({ ...base, deltaY: 120 })).toBe(-120)
  expect(wheelStep({ ...base, deltaY: -40 })).toBe(40)
})

test('line and page wheels are converted to pixels', () => {
  expect(wheelStep({ ...base, deltaY: 3, deltaMode: 1 })).toBe(-48)
  expect(wheelStep({ ...base, deltaY: 1, deltaMode: 2 })).toBe(-600)
})

test('sideways gestures and pinch zoom are left to the browser', () => {
  expect(wheelStep({ ...base, deltaX: 80, deltaY: 10 })).toBeUndefined()
  expect(wheelStep({ ...base, deltaY: 50, ctrlKey: true })).toBeUndefined()
  expect(wheelStep(base)).toBeUndefined()
})
