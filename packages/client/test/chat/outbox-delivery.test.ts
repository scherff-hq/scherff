import { expect, test } from 'bun:test'
import { ApiFailure, applyBoot, createApiClient, createOutbox, createState, en, mergeMessages } from '../../src'
import type { Outgoing, OutboxStore } from '../../src'
import { bootPayload, conversation, fakeApi, flush, manualTimers, message, ulid } from '../support'

function rig(options: { offline?: () => boolean; stored?: Outgoing[]; clock?: { now: number } } = {}) {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: [conversation(1)] }))
  const fake = fakeApi('/app/')
  fake.on('POST', 'intent', () => ({ body: { ok: true, messageId: ulid(9) } }))
  const real = createApiClient({ fetch: fake.fetch, base: '/app/' })
  const sent: unknown[] = []
  const api = {
    ...real,
    intent: (request: Parameters<typeof real.intent>[0]) => {
      sent.push(request)
      if (options.offline?.() === true) return Promise.reject(new ApiFailure(0, 'network'))
      return real.intent(request)
    },
  }
  const saved: Outgoing[][] = []
  const store: OutboxStore = {
    load: () => options.stored ?? [],
    save: (items) => {
      saved.push(items.map((item) => ({ ...item })))
    },
  }
  const timers = manualTimers()
  const clock = options.clock ?? { now: 1000 }
  const toasts: string[] = []
  let keys = 0
  const outbox = createOutbox({
    state,
    api,
    store,
    newKey: () => `key-${String((keys += 1))}`,
    retry: { withinMs: 60_000, everyMs: 5000, schedule: timers.schedule },
    toast: (text) => {
      toasts.push(text)
    },
    now: () => clock.now,
    changed: () => undefined,
  })
  return { state, outbox, saved, timers, toasts, sent, clock }
}

test('each queued message gets its own client key and the store sees every change', async () => {
  const { outbox, saved } = rig()
  outbox.send(ulid(1), 'one', undefined)
  outbox.send(ulid(1), 'two', undefined)
  await flush()
  expect(outbox.of(ulid(1)).map((item) => item.clientKey)).toEqual(['key-1', 'key-2'])
  expect(saved.length).toBeGreaterThan(2)
  expect(saved[1]?.map((item) => item.text)).toEqual(['one', 'two'])
})

test('a message the hub accepted leaves the store so it never comes back as unsent', async () => {
  const { outbox, saved } = rig()
  outbox.send(ulid(1), 'one', undefined)
  expect(saved.at(-1)?.map((item) => item.text)).toEqual(['one'])
  await flush()
  expect(outbox.of(ulid(1)).map((item) => item.status)).toEqual(['sent'])
  expect(saved.at(-1)).toEqual([])
})

test('a message settled by its echo while the send is still running leaves the store', () => {
  const { outbox, saved, state } = rig()
  outbox.send(ulid(1), 'one', undefined)
  mergeMessages(state, ulid(1), [message(9, ulid(1), { author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'one' }] })])
  outbox.reconcile()
  expect(outbox.of(ulid(1))).toEqual([])
  expect(saved.at(-1)).toEqual([])
})

test('messages left in the store come back as failed so they can be retried', () => {
  const stored: Outgoing = {
    key: 4,
    clientKey: 'old',
    conversationId: ulid(1),
    text: 'left behind',
    replyTo: undefined,
    status: 'sending',
    messageId: undefined,
    after: '',
    createdAt: 1,
  }
  const { outbox } = rig({ stored: [stored] })
  expect(outbox.of(ulid(1)).map((item) => [item.text, item.status, item.clientKey])).toEqual([['left behind', 'failed', 'old']])
  outbox.send(ulid(1), 'next', undefined)
  expect(outbox.of(ulid(1)).map((item) => item.key)).toEqual([4, 5])
})

test('an offline send is retried on its own within the window and keeps its client key', async () => {
  const state = { offline: true }
  const { outbox, timers, toasts, sent } = rig({ offline: () => state.offline })
  outbox.send(ulid(1), 'hello', undefined)
  await flush()
  expect(outbox.of(ulid(1)).map((item) => item.status)).toEqual(['failed'])
  expect(toasts).toEqual([])
  expect(timers.delays).toEqual([5000])
  state.offline = false
  timers.fire()
  await flush()
  expect(outbox.of(ulid(1)).map((item) => [item.status, item.clientKey])).toEqual([['sent', 'key-1']])
  expect(sent.length).toBe(2)
})

test('after the window an offline send stops retrying and says it was not sent', async () => {
  const { outbox, timers, toasts, clock } = rig({ offline: () => true })
  outbox.send(ulid(1), 'hello', undefined)
  await flush()
  clock.now = 1000 + 61_000
  timers.fire()
  await flush()
  expect(outbox.of(ulid(1)).map((item) => item.status)).toEqual(['failed'])
  expect(toasts).toEqual([en['chat.send_failed']])
  expect(timers.delays).toEqual([5000])
})

test('a discarded message is not retried', async () => {
  const { outbox, timers, sent } = rig({ offline: () => true })
  outbox.send(ulid(1), 'hello', undefined)
  await flush()
  const [item] = outbox.of(ulid(1))
  outbox.discard(item?.key ?? 0)
  timers.fire()
  await flush()
  expect(sent.length).toBe(1)
})

test('a retry that wakes up after the retry window sends nothing and leaves the message unsent', async () => {
  const clock = { now: 1000 }
  const { outbox, timers, sent } = rig({ offline: () => true, clock })
  outbox.send(ulid(1), 'one', undefined)
  await flush()
  clock.now += 3 * 3_600_000
  timers.fire()
  await flush()
  expect(sent).toHaveLength(1)
  expect(outbox.of(ulid(1)).map((item) => item.status)).toEqual(['failed'])
})

const left = (extra: Partial<Outgoing> = {}): Outgoing => ({
  key: 4,
  clientKey: 'old',
  conversationId: ulid(1),
  text: 'left behind',
  replyTo: undefined,
  status: 'failed',
  messageId: undefined,
  after: '',
  createdAt: 1000,
  ...extra,
})

test('a message left in the store goes out by itself with its first key while it is inside the window', async () => {
  const { outbox, timers, sent } = rig({ stored: [left()] })
  timers.fire()
  await flush()
  expect(sent).toMatchObject([{ clientKey: 'old', text: 'left behind' }])
  expect(outbox.of(ulid(1)).map((item) => item.status)).toEqual(['sent'])
})

test('a stored message that is too old or that the hub refused waits for the user', () => {
  expect(rig({ stored: [left({ createdAt: -100_000 })] }).timers.delays).toEqual([])
  expect(rig({ stored: [left({ refused: true })] }).timers.delays).toEqual([])
})

test('a closed outbox sends, saves and says nothing any more', async () => {
  const { outbox, timers, sent, saved, toasts } = rig({ offline: () => true })
  outbox.send(ulid(1), 'one', undefined)
  await flush()
  outbox.send(ulid(1), 'two', undefined)
  outbox.close()
  const before = saved.length
  timers.fire()
  await flush()
  expect(sent).toHaveLength(2)
  expect(saved).toHaveLength(before)
  expect(toasts).toEqual([])
})
