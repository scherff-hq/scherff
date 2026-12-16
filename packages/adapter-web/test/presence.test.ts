import { afterEach, expect, test } from 'bun:test'
import { createSocketHub } from '../src/server/api/socket'
import type { HubSocket } from '../src/server/api/socket'
import { cleanRigs, fakeCore } from '@scherff/sdk/testing'

afterEach(cleanRigs)

function socket(sessionId: string): HubSocket {
  return {
    data: { sessionId, kind: 'cookie', check: () => Promise.resolve(true), since: undefined, api: 2 },
    send: () => 0,
    close: () => undefined,
    getBufferedAmount: () => 0,
  }
}

function rig() {
  const clock = { now: 1_000 }
  const hub = createSocketHub({
    ctx: fakeCore().ctx,
    streams: { ownerOf: () => undefined, forget: () => undefined },
    recheckMs: 60_000,
    now: () => clock.now,
    visibleTtlMs: 60_000,
    idleMs: 120_000,
  })
  return { hub, clock }
}

test('a connected session that reported itself visible makes the hub active', () => {
  const { hub } = rig()
  expect(hub.anyVisible()).toBe(false)
  hub.attach(socket('s1'))
  hub.setVisible('s1', 'c1', true, 0)
  expect(hub.anyVisible()).toBe(true)
  hub.setVisible('s1', 'c1', false, 0)
  expect(hub.anyVisible()).toBe(false)
})

test('a visible report without an open socket does not count', () => {
  const { hub } = rig()
  hub.setVisible('s1', 'c1', true, 0)
  expect(hub.anyVisible()).toBe(false)
})

test('a report that is not refreshed in time stops counting', () => {
  const { hub, clock } = rig()
  hub.attach(socket('s1'))
  hub.setVisible('s1', 'c1', true, 0)
  clock.now += 59_000
  expect(hub.anyVisible()).toBe(true)
  clock.now += 2_000
  expect(hub.anyVisible()).toBe(false)
  hub.setVisible('s1', 'c1', true, 0)
  expect(hub.anyVisible()).toBe(true)
})

test('closing the last socket of a session forgets that it was visible', () => {
  const { hub } = rig()
  const first = socket('s1')
  hub.attach(first)
  hub.setVisible('s1', 'c1', true, 0)
  hub.detach(first)
  hub.attach(socket('s1'))
  expect(hub.anyVisible()).toBe(false)
})

test('two windows of one session are tracked apart so a late hidden report from one does not hide the other', () => {
  const { hub } = rig()
  hub.attach(socket('s1'))
  hub.setVisible('s1', 'a', true, 0)
  hub.setVisible('s1', 'b', true, 0)
  hub.setVisible('s1', 'a', false, 0)
  expect(hub.anyVisible()).toBe(true)
  hub.setVisible('s1', 'b', false, 0)
  expect(hub.anyVisible()).toBe(false)
})

test('a visible client with no input for longer than the idle limit stops counting', () => {
  const { hub } = rig()
  hub.attach(socket('s1'))
  hub.setVisible('s1', 'a', true, 119)
  expect(hub.anyVisible()).toBe(true)
  hub.setVisible('s1', 'a', true, 121)
  expect(hub.anyVisible()).toBe(false)
  hub.setVisible('s1', 'a', true, 0)
  expect(hub.anyVisible()).toBe(true)
})

test('an idle client keeps counting as idle as time passes without a new report of input', () => {
  const { hub, clock } = rig()
  hub.attach(socket('s1'))
  hub.setVisible('s1', 'a', true, 100)
  clock.now += 30_000
  expect(hub.anyVisible()).toBe(false)
})

test('reports from sessions that never open a socket are dropped once they expire', () => {
  const { hub, clock } = rig()
  hub.setVisible('ghost', 'a', true, 0)
  clock.now += 61_000
  expect(hub.anyVisible()).toBe(false)
  hub.attach(socket('ghost'))
  expect(hub.anyVisible()).toBe(false)
})
