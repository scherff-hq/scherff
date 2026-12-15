import { afterEach, expect, test } from 'bun:test'
import { cleanRigs, conversation, fakeCore, message, ulid } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'
import type { CoreEvent } from '@scherff/sdk'
import { startEventLoop } from '../../src/sync/events'
import type { EventLoop } from '../../src/sync/events'
import { waitFor } from '../support/fake-bot'

const loops: EventLoop[] = []

afterEach(async () => {
  for (const loop of loops.splice(0)) await loop.stop()
  cleanRigs()
})

interface Probe {
  seen: CoreEvent[]
  resyncs: number
  gate?: Promise<void>
}

function start(core: FakeCore, probe: Probe): EventLoop {
  const loop = startEventLoop(core.ctx, {
    async event(event) {
      if (probe.gate !== undefined) await probe.gate
      probe.seen.push(event)
    },
    resync() {
      probe.resyncs += 1
      return Promise.resolve()
    },
  })
  loops.push(loop)
  return loop
}

function opened(n: number): { type: 'conversation.opened'; conversation: ReturnType<typeof conversation> } {
  return { type: 'conversation.opened', conversation: conversation(n) }
}

test('the first start skips history and starts at the last sequence', async () => {
  const core = fakeCore()
  core.emit(opened(1))
  core.emit(opened(2))
  const probe: Probe = { seen: [], resyncs: 0 }
  start(core, probe)
  await Bun.sleep(30)
  expect(probe.seen).toHaveLength(0)
  core.emit(opened(3))
  await waitFor(() => probe.seen.length === 1, 'live event')
  await waitFor(() => core.rigged.store.get('cursor') === 3, 'cursor saved')
})

test('the cursor is saved only after the handler finished', async () => {
  const core = fakeCore()
  const probe: Probe = { seen: [], resyncs: 0 }
  let release = (): void => undefined
  probe.gate = new Promise<void>((resolve) => {
    release = resolve
  })
  start(core, probe)
  await Bun.sleep(10)
  core.emit(opened(1))
  await Bun.sleep(40)
  expect(core.rigged.store.get('cursor')).toBeUndefined()
  release()
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'cursor after handler')
})

test('a stored cursor replays only what came after it, once', async () => {
  const core = fakeCore()
  core.emit(opened(1))
  core.emit(opened(2))
  core.emit(opened(3))
  await core.rigged.ctx.kv.put('cursor', 1)
  const probe: Probe = { seen: [], resyncs: 0 }
  start(core, probe)
  await waitFor(() => probe.seen.length === 2, 'replay')
  expect(probe.seen.map((event) => event.seq)).toEqual([2, 3])
  await Bun.sleep(30)
  expect(probe.seen).toHaveLength(2)
})

test('events are handled in order and a failing handler is logged without losing the cursor', async () => {
  const core = fakeCore()
  const order: number[] = []
  const loop = startEventLoop(core.ctx, {
    async event(event) {
      await Bun.sleep(event.seq === 1 ? 20 : 0)
      order.push(event.seq)
      if (event.seq === 1) throw new Error('boom')
    },
    resync: () => Promise.resolve(),
  })
  loops.push(loop)
  await Bun.sleep(5)
  core.emit(opened(1))
  core.emit(opened(2))
  await waitFor(() => core.rigged.store.get('cursor') === 2, 'cursor past the failure')
  expect(order).toEqual([1, 2])
  expect(core.rigged.logged.some((entry) => entry.level === 'error' && entry.message.includes('event'))).toBe(true)
})

test('a resync event calls the resync handler and moves the cursor', async () => {
  const core = fakeCore()
  core.floor = 5
  await core.rigged.ctx.kv.put('cursor', 1)
  const probe: Probe = { seen: [], resyncs: 0 }
  start(core, probe)
  await waitFor(() => probe.resyncs === 1, 'resync handler')
  expect(probe.seen).toHaveLength(0)
  await waitFor(() => core.rigged.store.get('cursor') === 5, 'cursor at floor')
})

test('terminal stream events are not passed on and do not move the cursor', async () => {
  const core = fakeCore()
  const probe: Probe = { seen: [], resyncs: 0 }
  start(core, probe)
  await Bun.sleep(5)
  core.emit({ type: 'term.data', streamId: ulid(1), data: 'x' })
  core.emit({ type: 'message.created', message: message(1, ulid(2)) })
  await waitFor(() => probe.seen.length === 1, 'message event')
  expect(probe.seen[0]?.type).toBe('message.created')
})
