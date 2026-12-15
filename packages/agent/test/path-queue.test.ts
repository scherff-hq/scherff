import { describe, expect, test } from 'bun:test'
import { KeyedQueue } from '../src/index'

function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { wait, open }
}

const tick = () => Bun.sleep(1)

describe('KeyedQueue', () => {
  test('runs for the same key one after another and for different keys side by side', async () => {
    const queue = new KeyedQueue()
    const g = gate()
    const started: string[] = []
    const run = (key: string, name: string) =>
      queue.run(key, async () => {
        started.push(name)
        await g.wait
        return name
      })
    const all = Promise.all([run('demo', 'a1'), run('demo', 'a2'), run('gate', 'b1')])
    for (let i = 0; i < 5; i++) await tick()
    expect(started).toEqual(['a1', 'b1'])
    g.open()
    expect(await all).toEqual(['a1', 'a2', 'b1'])
    expect(started).toEqual(['a1', 'b1', 'a2'])
  })

  test('a failed run does not block the next one and still rejects for its caller', async () => {
    const queue = new KeyedQueue()
    const first = queue.run('k', () => Promise.reject(new Error('boom')))
    const second = queue.run('k', () => Promise.resolve('ok'))
    let message = ''
    try {
      await first
    } catch (e) {
      message = e instanceof Error ? e.message : ''
    }
    expect(message).toBe('boom')
    expect(await second).toBe('ok')
  })

  test('an idle key is forgotten', async () => {
    const queue = new KeyedQueue()
    await queue.run('k', () => Promise.resolve(1))
    await tick()
    expect(queue.size).toBe(0)
  })

  test('has tells whether a key still has work queued', async () => {
    const queue = new KeyedQueue()
    const g = gate()
    const run = queue.run('k', () => g.wait)
    expect(queue.has('k')).toBe(true)
    expect(queue.has('other')).toBe(false)
    g.open()
    await run
    await tick()
    expect(queue.has('k')).toBe(false)
  })
})
