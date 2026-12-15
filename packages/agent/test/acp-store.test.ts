import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AcpStore, type AcpEntry } from '../src/acp/store'
import { AgentState } from '../src/index'
import type { Clock } from '../src/util/clock'

const dirs: string[] = []
const DAY = 24 * 60 * 60 * 1000

const fixture = (keepDays: number | null = 60) => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-store-'))
  dirs.push(dir)
  const file = join(dir, 'state.json')
  const time = { now: 1_000_000_000_000 }
  const clock: Clock = { now: () => time.now, setTimeout: () => 0, clearTimeout: () => undefined }
  const state = new AgentState(file)
  return { file, time, state, store: new AcpStore(state, clock, keepDays) }
}

const entry = (over: Partial<AcpEntry> = {}): AcpEntry => ({
  provider: 'gemini',
  acpSessionId: 's1',
  cwd: '/x/demo',
  startedAt: 1,
  updatedAt: 1,
  title: '',
  live: true,
  ...over,
})

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('AcpStore', () => {
  test('state keeps the acp field through load and save', () => {
    const { state, store } = fixture()
    store.record('t1', entry())
    const loaded = state.load()
    expect(loaded.acp).toEqual({ t1: entry() })
    state.save({ ...loaded, tags: { c: 'sid' } })
    expect(state.load().acp).toEqual({ t1: entry() })
  })

  test('garbage acp entries are dropped on load', () => {
    const { file, state } = fixture()
    writeFileSync(file, JSON.stringify({ acp: { ok: entry(), bad: { provider: 3 }, worse: 'x' } }))
    expect(Object.keys(state.load().acp)).toEqual(['ok'])
  })

  test('the first prompt becomes the title and is never replaced', () => {
    const { store } = fixture()
    store.record('t1', entry())
    store.touch('t1', 'first question', 50)
    store.touch('t1', 'second question', 60)
    expect(store.get('t1')).toMatchObject({ title: 'first question', updatedAt: 60 })
  })

  test('past sessions are listed per provider and folder, newest first', () => {
    const { store } = fixture()
    store.record('a', entry({ acpSessionId: 'a', updatedAt: 10, title: 'old' }))
    store.record('b', entry({ acpSessionId: 'b', updatedAt: 30, title: 'new' }))
    store.record('c', entry({ acpSessionId: 'c', cwd: '/other', updatedAt: 40 }))
    store.record('d', entry({ acpSessionId: 'd', provider: 'qwen', updatedAt: 50 }))
    expect(store.past('gemini', '/x/demo')).toEqual([
      { sessionId: 'b', cwd: '/x/demo', title: 'new', mtime: 30 },
      { sessionId: 'a', cwd: '/x/demo', title: 'old', mtime: 10 },
    ])
    expect(store.past('gemini', '/x/demo', 1).map((p) => p.sessionId)).toEqual(['b'])
    expect(store.past('qwen', '/x/demo').map((p) => p.sessionId)).toEqual(['d'])
  })

  test('a session is found by provider and id', () => {
    const { store } = fixture()
    store.record('t1', entry({ acpSessionId: 'abc' }))
    expect(store.bySessionId('gemini', 'abc')?.tag).toBe('t1')
    expect(store.bySessionId('qwen', 'abc')).toBeUndefined()
    expect(store.bySessionId('gemini', 'zzz')).toBeUndefined()
  })

  test('live entries are the ones not ended', () => {
    const { store } = fixture()
    store.record('a', entry())
    store.record('b', entry({ acpSessionId: 'b' }))
    store.setLive('b', false)
    expect(store.liveEntries().map(([tag]) => tag)).toEqual(['a'])
  })

  test('entries older than the configured days are removed, live ones stay', () => {
    const { time, store } = fixture(60)
    const base = time.now
    store.record('stale', entry({ acpSessionId: 'x', updatedAt: base - 61 * DAY, live: false }))
    store.record('fresh', entry({ acpSessionId: 'y', updatedAt: base - 59 * DAY, live: false }))
    store.record('running', entry({ acpSessionId: 'z', updatedAt: base - 90 * DAY, live: true }))
    store.prune()
    expect(Object.keys(store.all()).sort()).toEqual(['fresh', 'running'])
  })

  test('null keeps everything', () => {
    const { time, store } = fixture(null)
    store.record('old', entry({ updatedAt: time.now - 900 * DAY, live: false }))
    store.prune()
    expect(Object.keys(store.all())).toEqual(['old'])
  })
})
