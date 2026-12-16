import { expect, test } from 'bun:test'
import { createBatcher, splitChunks } from '../../src/terminal/input-batch'
import { flush } from '../support'

function rig() {
  const sent: string[] = []
  const gates: (() => void)[] = []
  let failures = 0
  const batcher = createBatcher({
    send: (chunk) => {
      sent.push(chunk)
      return new Promise<void>((resolve) => {
        gates.push(resolve)
      })
    },
    fail: () => {
      failures += 1
    },
  })
  const answer = async (): Promise<void> => {
    gates.shift()?.()
    await flush()
  }
  return { sent, batcher, answer, failures: () => failures }
}

test('keys typed in the same tick leave as one chunk with no timer', async () => {
  const r = rig()
  r.batcher.push('a')
  r.batcher.push('b')
  r.batcher.push('c')
  await flush()
  expect(r.sent).toEqual(['abc'])
})

test('keys typed while a send is in flight wait and leave together once it is answered', async () => {
  const r = rig()
  r.batcher.push('a')
  await flush()
  r.batcher.push('b')
  await flush()
  r.batcher.push('c')
  await flush()
  expect(r.sent).toEqual(['a'])
  await r.answer()
  expect(r.sent).toEqual(['a', 'bc'])
  await r.answer()
  expect(r.sent).toEqual(['a', 'bc'])
})

test('input over 1000 characters is split in order and never dropped', async () => {
  const r = rig()
  const text = 'x'.repeat(2500)
  r.batcher.push(text)
  await flush()
  await r.answer()
  await r.answer()
  expect(r.sent.map((chunk) => chunk.length)).toEqual([1000, 1000, 500])
  expect(r.sent.join('')).toBe(text)
})

test('a surrogate pair is never cut between two chunks', () => {
  const text = `${'a'.repeat(999)}😀${'b'.repeat(5)}`
  const chunks = splitChunks(text, 1000)
  expect(chunks.join('')).toBe(text)
  expect(chunks[0]?.length).toBe(999)
  for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(1000)
})

test('a failed send stops the rest and reports once', async () => {
  const sent: string[] = []
  let failures = 0
  const batcher = createBatcher({
    send: (chunk) => {
      sent.push(chunk)
      return Promise.reject(new Error('down'))
    },
    fail: () => {
      failures += 1
    },
  })
  batcher.push('y'.repeat(2500))
  await flush()
  batcher.push('more')
  await flush()
  expect(sent).toHaveLength(1)
  expect(failures).toBe(1)
})

test('stopping drops what is waiting and ignores later input', async () => {
  const r = rig()
  r.batcher.push('first')
  await flush()
  r.batcher.push('waiting')
  r.batcher.stop()
  await r.answer()
  r.batcher.push('more')
  await flush()
  expect(r.sent).toEqual(['first'])
})
