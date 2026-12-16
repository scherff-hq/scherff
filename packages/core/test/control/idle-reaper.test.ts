import { describe, expect, test } from 'bun:test'
import type { NoticeCode, NoticeParams } from '@scherff/sdk'
import { IdleReaper, IDLE_SWEEP_MS } from '../../src/index'
import type { HubSession } from '../../src/index'
import { snap } from '../support/sessions'

const MIN = 60_000
const NOW = 100_000_000

interface Sent {
  tag: string
  code: NoticeCode
  buttons: boolean
  id: string | undefined
}

function session(over: Partial<HubSession> = {}): HubSession {
  const tag = over.tag ?? 'abcd1234'
  return {
    ...snap(tag, { sessionId: 'sid-1', lastSeen: NOW - 721 * MIN }),
    key: `${tag}@mac`,
    machineId: 'mac',
    conversationId: '01HZZZZZZZZZZZZZZZZZZZZZZ0',
    ...over,
  }
}

type StopFn = (tag: string) => Promise<boolean>

function setup(sessions: HubSession[], stop: StopFn = () => Promise.resolve(true), detached: (tag: string) => boolean = () => true) {
  const stopCalls: string[] = []
  const detachedCalls: string[] = []
  const sends: Sent[] = []
  const edits: { id: string; code: NoticeCode; params?: NoticeParams }[] = []
  const errors: unknown[] = []
  const closed: string[] = []
  const timers: { fn: () => void; ms: number }[] = []
  const kept = new Set<string>()
  let now = NOW
  let next = 900
  const reaper = new IdleReaper({
    sessions: () => sessions.map((s) => ({ ...s })),
    session: (key) => sessions.find((s) => s.key === key),
    closeMinutes: 720,
    warnMinutes: 10,
    isKeptOpen: (s) => Promise.resolve(s.sessionId !== undefined && kept.has(s.sessionId)),
    isDetached: (s) => {
      detachedCalls.push(s.tag)
      return Promise.resolve(detached(s.tag))
    },
    stopIfDetached: (s) => {
      stopCalls.push(s.tag)
      return stop(s.tag)
    },
    clock: {
      now: () => now,
      setTimeout: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimeout: () => undefined,
    },
    send: (s, code, _params, buttons) => {
      const id = s.conversationId === undefined ? undefined : `m${String(next++)}`
      sends.push({ tag: s.tag, code, buttons: buttons === true, id })
      return Promise.resolve(id)
    },
    edit: (id, code, params) => {
      edits.push({ id, code, ...(params === undefined ? {} : { params }) })
      return Promise.resolve()
    },
    markClosed: (s) => {
      closed.push(s.tag)
      return Promise.resolve()
    },
    onError: (e) => errors.push(e),
  })
  return { reaper, closed, stopCalls, detachedCalls, sends, edits, errors, timers, kept, setNow: (t: number) => (now = t) }
}

const codes = (t: ReturnType<typeof setup>) => t.sends.map((x) => `${x.tag} ${x.code}`)

describe('idle reaper', () => {
  test('warns at close minus warn minutes, not before, and only once', async () => {
    const t = setup([session({ lastSeen: NOW - 709 * MIN })])
    await t.reaper.sweep()
    expect(t.sends).toEqual([])
    t.setNow(NOW + MIN)
    await t.reaper.sweep()
    expect(t.sends).toEqual([{ tag: 'abcd1234', code: 'idle_warning', buttons: true, id: 'm900' }])
    expect(t.stopCalls).toEqual([])
    t.setNow(NOW + 2 * MIN)
    await t.reaper.sweep()
    expect(t.sends).toHaveLength(1)
  })

  test('closes a warned session at the limit and drops the warning buttons', async () => {
    const t = setup([session({ lastSeen: NOW - 710 * MIN })])
    await t.reaper.sweep()
    t.setNow(NOW + 9 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual([])
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual(['abcd1234'])
    expect(t.sends.map((x) => x.code)).toEqual(['idle_warning', 'idle_closed'])
    expect(t.edits).toEqual([{ id: 'm900', code: 'idle_warning', params: { minutes: 10 } }])
    expect(t.closed).toEqual(['abcd1234'])
  })

  test('a session already past the limit is warned first and closed only after the warn minutes', async () => {
    const t = setup([session({ lastSeen: NOW - 2000 * MIN })])
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual([])
    expect(t.sends.map((x) => x.code)).toEqual(['idle_warning'])
    t.setNow(NOW + 9 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual([])
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual(['abcd1234'])
  })

  test('new activity cancels the pending warning and drops its buttons', async () => {
    const s = session({ lastSeen: NOW - 715 * MIN })
    const t = setup([s])
    await t.reaper.sweep()
    expect(t.sends).toHaveLength(1)
    s.lastSeen = NOW + MIN
    t.setNow(NOW + 20 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual([])
    expect(t.edits).toEqual([{ id: 'm900', code: 'idle_cancelled' }])
    expect(t.sends).toHaveLength(1)
  })

  test('idle is measured from activeAt, not from a fresh lastSeen', async () => {
    const s = session({ lastSeen: NOW, activeAt: NOW - 715 * MIN })
    const t = setup([s])
    await t.reaper.sweep()
    expect(t.sends.map((x) => x.code)).toEqual(['idle_warning'])
    s.activeAt = NOW + MIN
    t.setNow(NOW + 20 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual([])
    expect(t.edits).toEqual([{ id: 'm900', code: 'idle_cancelled' }])
  })

  test('the live session is re-checked right before closing', async () => {
    const a = session({ tag: 'aaaa1111', sessionId: 'sid-a' })
    const b = session({ tag: 'bbbb2222', sessionId: 'sid-b' })
    const t = setup([a, b], (tag) => {
      if (tag === 'aaaa1111') b.status = 'busy'
      return Promise.resolve(true)
    })
    await t.reaper.sweep()
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual(['aaaa1111'])
  })

  test('a session outside a detached scherff tmux is neither warned nor closed', async () => {
    const t = setup(
      [session({ lastSeen: NOW - 2000 * MIN })],
      () => Promise.resolve(true),
      () => false,
    )
    await t.reaper.sweep()
    t.setNow(NOW + 30 * MIN)
    await t.reaper.sweep()
    expect(t.detachedCalls).toEqual(['abcd1234', 'abcd1234'])
    expect(t.sends).toEqual([])
    expect(t.stopCalls).toEqual([])
  })

  test('only detached sessions are warned and then closed', async () => {
    const t = setup(
      [session({ tag: 'aaaa1111', sessionId: 'sid-a' }), session({ tag: 'bbbb2222', sessionId: 'sid-b' })],
      () => Promise.resolve(true),
      (tag) => tag === 'bbbb2222',
    )
    await t.reaper.sweep()
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    expect(codes(t)).toEqual(['bbbb2222 idle_warning', 'bbbb2222 idle_closed'])
    expect(t.stopCalls).toEqual(['bbbb2222'])
  })

  test('a session attached after the warning is not closed', async () => {
    let attached = false
    const t = setup(
      [session()],
      () => Promise.resolve(!attached),
      () => !attached,
    )
    await t.reaper.sweep()
    expect(t.sends.map((x) => x.code)).toEqual(['idle_warning'])
    attached = true
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual(['abcd1234'])
    expect(t.sends.map((x) => x.code)).toEqual(['idle_warning'])
  })

  test('kept open sessions are never warned or closed', async () => {
    const t = setup([session({ lastSeen: NOW - 2000 * MIN })])
    t.kept.add('sid-1')
    await t.reaper.sweep()
    t.setNow(NOW + 30 * MIN)
    await t.reaper.sweep()
    expect(t.sends).toEqual([])
    expect(t.stopCalls).toEqual([])
  })

  test('keeping a warned session open forgets the warning without touching the message', async () => {
    const t = setup([session({ lastSeen: NOW - 715 * MIN })])
    await t.reaper.sweep()
    t.kept.add('sid-1')
    t.setNow(NOW + 30 * MIN)
    await t.reaper.sweep()
    t.kept.delete('sid-1')
    t.setNow(NOW + 31 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual([])
    expect(t.edits).toEqual([])
    expect(t.sends.map((x) => x.code)).toEqual(['idle_warning', 'idle_warning'])
  })

  for (const status of ['busy', 'awaiting_answer', 'awaiting_permission'] as const) {
    test(`never warns or closes a ${status} session`, async () => {
      const t = setup([session({ status, lastSeen: NOW - 2000 * MIN })])
      await t.reaper.sweep()
      t.setNow(NOW + 30 * MIN)
      await t.reaper.sweep()
      expect(t.sends).toEqual([])
      expect(t.stopCalls).toEqual([])
    })
  }

  test('skips disconnected sessions', async () => {
    const t = setup([session({ connected: false })])
    await t.reaper.sweep()
    expect(t.sends).toEqual([])
  })

  test('posts no closed note while attached and retries every sweep', async () => {
    const t = setup([session()], () => Promise.resolve(false))
    await t.reaper.sweep()
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    t.setNow(NOW + 11 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual(['abcd1234', 'abcd1234'])
    expect(t.sends.map((x) => x.code)).toEqual(['idle_warning'])
  })

  test('a session without a conversation is warned silently and still closed', async () => {
    const bare = session()
    delete bare.conversationId
    const t = setup([bare])
    await t.reaper.sweep()
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual(['abcd1234'])
    expect(t.edits).toEqual([])
  })

  test('a failing session does not block the others', async () => {
    let calls = 0
    const t = setup([session({ tag: 'aaaa1111', sessionId: 'sid-a' }), session({ tag: 'bbbb2222', sessionId: 'sid-b' })], () => {
      calls += 1
      return calls === 1 ? Promise.reject(new Error('machine offline')) : Promise.resolve(true)
    })
    await t.reaper.sweep()
    t.setNow(NOW + 10 * MIN)
    await t.reaper.sweep()
    expect(t.stopCalls).toEqual(['aaaa1111', 'bbbb2222'])
    expect(t.errors).toHaveLength(1)
    expect((t.errors[0] as Error).message).toBe('machine offline')
    expect(codes(t)).toEqual(['aaaa1111 idle_warning', 'bbbb2222 idle_warning', 'bbbb2222 idle_closed'])
  })

  test('start sweeps every minute until stopped', async () => {
    const t = setup([session()])
    t.reaper.start()
    expect(t.timers.map((x) => x.ms)).toEqual([IDLE_SWEEP_MS])
    expect(IDLE_SWEEP_MS).toBe(60_000)
    t.timers[0]?.fn()
    await Bun.sleep(5)
    expect(t.sends).toHaveLength(1)
    expect(t.timers).toHaveLength(2)
    t.reaper.stop()
    t.timers[1]?.fn()
    await Bun.sleep(5)
    expect(t.sends).toHaveLength(1)
  })
})
