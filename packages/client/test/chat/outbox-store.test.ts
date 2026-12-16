import { expect, test } from 'bun:test'
import { createOutboxStore, OUTBOX_KEY } from '../../src'
import type { Outgoing } from '../../src'

function memory(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [[OUTBOX_KEY, initial]])
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

const item: Outgoing = {
  key: 1,
  clientKey: 'k',
  conversationId: 'c',
  text: 'hi',
  replyTo: undefined,
  status: 'failed',
  messageId: undefined,
  after: '',
  createdAt: 5,
}

test('the store writes the unsent messages and removes the key when none are left', () => {
  const storage = memory()
  const store = createOutboxStore(storage)
  store.save([item])
  expect(store.load().map((stored) => stored.text)).toEqual(['hi'])
  store.save([])
  expect(storage.data.has(OUTBOX_KEY)).toBe(false)
})

test('the store ignores damaged content and entries of the wrong shape', () => {
  expect(createOutboxStore(memory('{')).load()).toEqual([])
  expect(createOutboxStore(memory(JSON.stringify([{ key: 'x' }, { ...item }]))).load().length).toBe(1)
})
