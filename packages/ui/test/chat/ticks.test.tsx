import { expect, test } from 'bun:test'
import type { Message } from '@scherff/sdk/browser'
import { en, tr } from '@scherff/client'
import { TickMark } from '../../src/chat/TickMark'
import type { Tick } from '../../src/chat/TickMark'
import { tokens } from '../../src/theme/tokens'
import { renderUi } from '../render'
import { chatRig, CONV, flush, message, ulid } from './support'

function make(options: Parameters<typeof chatRig>[0] = {}) {
  return chatRig({ history: { 1: [message(1, ulid(CONV))] }, ...options })
}

const echo = (n: number, text: string, extra: Partial<Message> = {}): Message =>
  message(n, ulid(CONV), { author: { kind: 'user' }, blocks: [{ type: 'markdown', text }], ...extra })

const bubbleOf = (rig: ReturnType<typeof make>, n: number): HTMLElement => {
  const found = rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id') === ulid(n))
  if (found === undefined) throw new Error('no bubble')
  return found
}
const pending = (rig: ReturnType<typeof make>): HTMLElement => {
  const found = rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id')?.startsWith('pending-'))
  if (found === undefined) throw new Error('no pending bubble')
  return found
}
const tick = (root: Element): Element | null => root.querySelector('[data-testid="tick"]')

test('a message on its way shows a static clock with a label and no spinner', async () => {
  const rig = make()
  await rig.open(CONV)
  const gate = rig.fake.hold('POST', 'intent')
  rig.send('hello')
  const bubble = pending(rig)
  const mark = tick(bubble)
  expect(mark?.getAttribute('data-state')).toBe('sending')
  expect(mark?.getAttribute('aria-label')).toBe(en['chat.tick_sending'])
  expect(mark?.getAttribute('role')).toBe('img')
  expect(bubble.querySelector('[data-testid="spinner"]')).toBeNull()
  expect(bubble.textContent).toMatch(/\d:\d\d/)
  gate.release()
  await flush()
})

test('the stored echo keeps the same node and turns the clock into one tick, a later update into two, without touching anything else', async () => {
  const rig = make()
  await rig.open(CONV)
  const gate = rig.fake.hold('POST', 'intent')
  rig.send('steady')
  const bubble = pending(rig)
  const body = bubble.querySelector('[data-testid="bubble"]')
  rig.receive(echo(7, 'steady', { delivery: 'stored' }))
  gate.release()
  await flush()
  const row = bubbleOf(rig, 7)
  expect(row === bubble).toBe(true)
  expect(tick(row)?.getAttribute('data-state')).toBe('stored')
  expect(tick(row)?.getAttribute('aria-label')).toBe(en['chat.tick_stored'])
  const before = rig.ids()
  expect(row.querySelector('[data-testid="bubble"]')).toBe(body)
  rig.receive(echo(7, 'steady', { delivery: 'delivered' }))
  const after = bubbleOf(rig, 7)
  expect(after === bubble).toBe(true)
  expect(after.querySelector('[data-testid="bubble"]')).toBe(body)
  expect(after.getAttribute('data-fresh')).toBe('false')
  expect(tick(after)?.getAttribute('data-state')).toBe('delivered')
  expect(tick(after)?.getAttribute('aria-label')).toBe(en['chat.tick_delivered'])
  expect(rig.ids()).toEqual(before)
  expect(after.querySelectorAll('[data-testid="tick"]').length).toBe(1)
})

test('a delivery update does not mark anything unread or add to the jump counter', async () => {
  const rig = make()
  await rig.open(CONV)
  rig.receive(echo(5, 'mine', { delivery: 'stored' }))
  const unread = rig.state.readState.get(ulid(CONV))?.unread
  rig.receive(echo(5, 'mine', { delivery: 'delivered' }))
  expect(rig.state.readState.get(ulid(CONV))?.unread).toBe(unread)
  expect(rig.view.queryByTestId('down-count')).toBeNull()
})

test('a message without a delivery state shows no tick, and replies from the session never do', async () => {
  const rig = make()
  await rig.open(CONV)
  rig.receive(echo(5, 'old one'))
  expect(tick(bubbleOf(rig, 5))).toBeNull()
  expect(tick(bubbleOf(rig, 1))).toBeNull()
})

test('an edit still redraws the bubble text and keeps the tick', async () => {
  const rig = make()
  await rig.open(CONV)
  rig.receive(echo(5, 'first', { delivery: 'delivered' }))
  rig.receive(echo(5, 'second', { delivery: 'delivered', editedAt: 9 }))
  const row = bubbleOf(rig, 5)
  expect(row.textContent).toContain('second')
  expect(tick(row)?.getAttribute('data-state')).toBe('delivered')
})

test('a failed send keeps the failed state with retry and no tick', async () => {
  const rig = make()
  await rig.open(CONV)
  rig.result.value = { ok: false, code: 'awaiting_answer' }
  rig.result.status = 200
  rig.send('nope')
  await flush()
  const failed = pending(rig)
  expect(failed.getAttribute('data-state')).toBe('failed')
  expect(failed.querySelector('[data-testid="retry"]')).not.toBeNull()
  expect(tick(failed)).toBeNull()
})

test('the tick labels exist in both languages', () => {
  for (const key of ['chat.tick_sending', 'chat.tick_stored', 'chat.tick_delivered', 'chat.tick_read'] as const) {
    expect(en[key].length).toBeGreaterThan(0)
    expect(tr[key].length).toBeGreaterThan(0)
    expect(tr[key]).not.toBe(en[key])
  }
})

test('a message on its way already holds the place of its tools so the confirmed bubble keeps its width', async () => {
  const rig = make()
  await rig.open(CONV)
  const gate = rig.fake.hold('POST', 'intent')
  rig.send('steady')
  const bubble = pending(rig)
  const held = bubble.querySelector('[data-testid="tools"]')
  expect(held?.children.length).toBe(2)
  rig.receive(echo(7, 'steady', { delivery: 'stored' }))
  gate.release()
  await flush()
  expect(bubble.querySelectorAll('[data-testid="tools"]').length).toBe(1)
  expect(bubble.querySelectorAll('[data-testid="tools"] [role="button"]').length).toBe(2)
})

const stroke = (root: Element | null): string | null | undefined => root?.querySelector('path')?.getAttribute('stroke')

test('a read update turns the grey double tick into the accent double tick on the same node, with a short label in both languages', async () => {
  const rig = make()
  await rig.open(CONV)
  rig.receive(echo(7, 'asked', { delivery: 'delivered' }))
  const row = bubbleOf(rig, 7)
  const grey = stroke(tick(row))
  expect(tick(row)?.getAttribute('data-state')).toBe('delivered')
  rig.receive(echo(7, 'asked', { delivery: 'read' }))
  const after = bubbleOf(rig, 7)
  expect(after === row).toBe(true)
  expect(tick(after)?.getAttribute('data-state')).toBe('read')
  expect(tick(after)?.getAttribute('aria-label')).toBe(en['chat.tick_read'])
  expect(en['chat.tick_read']).toBe('Read, the session started answering')
  expect(tr['chat.tick_read']).toBe('Okundu, oturum cevaplamaya başladı')
  expect(stroke(tick(after))).toBe(tokens.color.readOut)
  expect(grey).toBe(tokens.color.metaOut)
  expect(after.querySelectorAll('[data-testid="tick"]').length).toBe(1)
})

test('earlier messages turn read one by one as updates arrive while a later one stays delivered', async () => {
  const rig = make()
  await rig.open(CONV)
  rig.receive(echo(5, 'one', { delivery: 'delivered' }))
  rig.receive(echo(6, 'two', { delivery: 'delivered' }))
  rig.receive(echo(5, 'one', { delivery: 'read' }))
  expect(tick(bubbleOf(rig, 5))?.getAttribute('data-state')).toBe('read')
  expect(tick(bubbleOf(rig, 6))?.getAttribute('data-state')).toBe('delivered')
})

test('a delivery state a newer hub invents later shows as delivered instead of breaking the bubble', async () => {
  const rig = make()
  await rig.open(CONV)
  rig.receive(echo(5, 'future', { delivery: 'seen' as Message['delivery'] }))
  expect(tick(bubbleOf(rig, 5))?.getAttribute('data-state')).toBe('delivered')
})

test('the tick mark itself renders an unknown state as delivered in both sizes without throwing', () => {
  for (const short of [false, true]) {
    const view = renderUi(<TickMark short={short} state={'seen' as Tick} />)
    const mark = view.container.querySelector('[data-testid="tick"]')
    expect(mark?.getAttribute('aria-label')).toBe(short ? en['list.tick_delivered'] : en['chat.tick_delivered'])
    view.unmount()
  }
})
