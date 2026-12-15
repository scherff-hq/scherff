import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { Day, PinnedDay } from '../../src/chat/Day'
import { DAY_IDLE_MS, DAY_MARGIN_BOTTOM, DAY_MARGIN_TOP } from '../../src/chat/constants'
import { createPin } from '../../src/chat/day-pin'
import { renderUi } from '../render'
import { act } from './support'

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

function mounted() {
  const pin = createPin()
  const view = renderUi(
    <>
      <Day label="Yesterday" pin={pin} rowKey="d1" />
      <PinnedDay pin={pin} />
    </>,
  )
  return { pin, view }
}

const hidden = (view: ReturnType<typeof mounted>['view']): boolean => view.getByTestId('pinned-day').getAttribute('aria-hidden') === 'true'

test('the floating day pill stays hidden while the chat is idle even with a day pinned', () => {
  const { pin, view } = mounted()
  act(() => {
    pin.set({ key: 'd1', label: 'Yesterday' })
  })
  expect(hidden(view)).toBe(true)
  expect(getComputedStyle(view.getByTestId('day')).opacity).not.toBe('0')
})

test('the floating day pill shows on user scroll and hides the inline row for the same day', () => {
  const { pin, view } = mounted()
  act(() => {
    pin.set({ key: 'd1', label: 'Yesterday' })
    pin.touch()
  })
  expect(hidden(view)).toBe(false)
  expect(getComputedStyle(view.getByTestId('day')).opacity).toBe('0')
})

test('the floating day pill hides again one idle delay after the last scroll', () => {
  const { pin, view } = mounted()
  act(() => {
    pin.set({ key: 'd1', label: 'Yesterday' })
    pin.touch()
  })
  act(() => {
    jest.advanceTimersByTime(DAY_IDLE_MS - 1)
    pin.touch()
  })
  act(() => {
    jest.advanceTimersByTime(DAY_IDLE_MS - 1)
  })
  expect(hidden(view)).toBe(false)
  act(() => {
    jest.advanceTimersByTime(1)
  })
  expect(hidden(view)).toBe(true)
  expect(getComputedStyle(view.getByTestId('day')).opacity).not.toBe('0')
})

test('a fling keeps the floating day pill up until it stops, then it hides one idle delay later', () => {
  const { pin, view } = mounted()
  act(() => {
    pin.set({ key: 'd1', label: 'Yesterday' })
    pin.touch()
    pin.hold()
  })
  act(() => {
    jest.advanceTimersByTime(DAY_IDLE_MS * 5)
  })
  expect(hidden(view)).toBe(false)
  act(() => {
    pin.release()
    jest.advanceTimersByTime(DAY_IDLE_MS)
  })
  expect(hidden(view)).toBe(true)
})

test('a fling the reader did not start, such as the keyboard or a sent message moving the list, never shows the floating day pill', () => {
  const { pin, view } = mounted()
  act(() => {
    pin.set({ key: 'd1', label: 'Yesterday' })
    pin.hold()
    pin.release()
  })
  expect(pin.reading()).toBe(false)
  expect(hidden(view)).toBe(true)
})

test('a day pin without any reader gesture never shows the floating day pill', () => {
  const { pin, view } = mounted()
  act(() => {
    pin.set({ key: 'd1', label: 'Yesterday' })
  })
  expect(pin.reading()).toBe(false)
  expect(hidden(view)).toBe(true)
})

test('the inline day row spaces itself from the constants', () => {
  const { view } = mounted()
  const style = getComputedStyle(view.getByTestId('day'))
  expect([style.marginTop, style.marginBottom]).toEqual([`${String(DAY_MARGIN_TOP)}px`, `${String(DAY_MARGIN_BOTTOM)}px`])
})
