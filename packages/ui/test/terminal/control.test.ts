import { expect, test } from 'bun:test'
import { createTerminalControl } from '../../src/terminal/control'

test('opening another session terminal while one is open switches to it', () => {
  const control = createTerminalControl()
  let changes = 0
  control.watch(() => {
    changes += 1
  })
  control.open('first')
  control.open('second')
  expect(control.current()).toBe('second')
  expect(changes).toBe(2)
})

test('opening the terminal that is already open changes nothing', () => {
  const control = createTerminalControl()
  let changes = 0
  control.open('first')
  control.watch(() => {
    changes += 1
  })
  control.open('first')
  expect(control.current()).toBe('first')
  expect(changes).toBe(0)
})
