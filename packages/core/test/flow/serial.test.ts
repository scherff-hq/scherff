import { describe, expect, test } from 'bun:test'
import { createSerial } from '../../src/index'
import { noop } from '../support/helpers'

describe('serial', () => {
  test('tasks of one key run in order, keys do not wait for each other and an error does not stop the queue', async () => {
    const errors: unknown[] = []
    const serial = createSerial((e) => errors.push(e))
    const order: string[] = []
    let release = noop
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    void serial('a', async () => {
      await gate
      order.push('a1')
    })
    void serial('a', () => {
      order.push('a2')
      return Promise.reject(new Error('boom'))
    })
    void serial('a', () => {
      order.push('a3')
      return Promise.resolve()
    })
    await serial('b', () => {
      order.push('b1')
      return Promise.resolve()
    })
    expect(order).toEqual(['b1'])
    release()
    await serial.settled()
    expect(order).toEqual(['b1', 'a1', 'a2', 'a3'])
    expect(errors).toHaveLength(1)
  })
})
