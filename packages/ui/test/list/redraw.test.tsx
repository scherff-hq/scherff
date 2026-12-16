import { expect, test } from 'bun:test'
import { applyEvent } from '@scherff/client'
import { act, conversation, fireEvent, message, must, rig, rowOf, ulid, within } from './support'
import type { ListRig } from './support'

function watch(r: ListRig, ns: number[]): { changed: () => number[]; stop: () => void } {
  const win = must(rowOf(r, ns[0] ?? 1)).ownerDocument.defaultView as unknown as { MutationObserver: typeof MutationObserver }
  const touched = new Set<number>()
  const observers = ns.map((n) => {
    const observer = new win.MutationObserver(() => {
      touched.add(n)
    })
    observer.observe(must(rowOf(r, n)), { subtree: true, childList: true, characterData: true, attributes: true })
    return observer
  })
  return {
    changed: () => [...touched],
    stop: () => {
      for (const observer of observers) observer.disconnect()
    },
  }
}

test('an incoming message redraws only the conversation it belongs to', async () => {
  const r = rig({ conversations: [conversation(1, { updatedAt: 30 }), conversation(2, { updatedAt: 20 }), conversation(3, { updatedAt: 10 })] })
  const before = [1, 2, 3].map((n) => rowOf(r, n))
  const watcher = watch(r, [1, 2, 3])
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 1, at: 1, message: message(10, ulid(2)) })
  })
  expect(rowOf(r, 1)).toBe(before[0] ?? null)
  expect(rowOf(r, 3)).toBe(before[2] ?? null)
  expect(within(rowOf(r, 2), 'badge')?.textContent).toBe('1')
  await r.settle()
  expect(watcher.changed()).toEqual([2])
  act(() => {
    applyEvent(r.state, { type: 'conversation.read', seq: 2, at: 1, conversationId: ulid(3), messageId: ulid(1) })
  })
  expect(rowOf(r, 1)).toBe(before[0] ?? null)
  expect(rowOf(r, 3)).toBe(before[2] ?? null)
  await r.settle()
  expect(watcher.changed()).toEqual([2])
  watcher.stop()
})

test('a row keeps handlers that act on the latest conversation after it was reused', () => {
  const r = rig({ conversations: [conversation(1, { title: 'Old' }), conversation(2)] })
  act(() => {
    applyEvent(r.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(2, { title: 'Newer' }) })
  })
  fireEvent.click(must(rowOf(r, 1)))
  expect(r.state.current).toBe(ulid(1))
})

test('a message moves one row to the top without replacing the rows around it', async () => {
  const r = rig({ conversations: Array.from({ length: 30 }, (_, i) => conversation(i + 1, { updatedAt: 1000 - i })) })
  const before = Array.from({ length: 30 }, (_, i) => rowOf(r, i + 1))
  act(() => {
    applyEvent(r.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(20, { updatedAt: 5000 }) })
  })
  await r.settle()
  expect(r.rows()[0]).toBe('Conversation 20')
  for (let n = 1; n <= 30; n += 1) if (n !== 20) expect(rowOf(r, n)).toBe(before[n - 1] ?? null)
})
