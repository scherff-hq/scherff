import { expect, test } from 'bun:test'
import { rejection } from '@scherff/sdk/testing'
import { createChatQueue } from '../src/bot/queue'

test('tasks run one at a time in the order they were queued', async () => {
  const queue = createChatQueue()
  const order: string[] = []
  const slow = queue.run(async () => {
    order.push('slow start')
    await Bun.sleep(30)
    order.push('slow end')
    return 1
  })
  const fast = queue.run(() => {
    order.push('fast')
    return Promise.resolve(2)
  })
  expect(await Promise.all([slow, fast])).toEqual([1, 2])
  expect(order).toEqual(['slow start', 'slow end', 'fast'])
})

test('a failed job rejects its caller and does not block the next one', async () => {
  const queue = createChatQueue()
  const failing = queue.run(() => Promise.reject(new Error('boom')))
  const next = queue.run(() => Promise.resolve('ok'))
  expect((await rejection(failing)).message).toBe('boom')
  expect(await next).toBe('ok')
})
