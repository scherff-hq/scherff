import { afterEach, expect, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TranscriptStore, sourceBytes, validTranscriptKey } from '../../src/index'
import type { TranscriptStoreOptions } from '../../src/index'
import { manualClock } from '../input/support'
import { SID, SID2, entry, jl, tmpRoot } from './support'

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

const make = (options: Partial<TranscriptStoreOptions> = {}) => {
  const clock = manualClock(1_700_000_000_000)
  const store = new TranscriptStore(join(tmpRoot(cleanups), 'transcripts'), { clock, ...options })
  return { store, clock }
}

const end = (lines: string[]): number => Buffer.byteLength(jl(lines))

test('appends in order, skips overlap and asks for the stored offset on a gap', () => {
  const { store } = make()
  const a = [entry(1), entry(2), entry(3)]
  expect(store.append('mac', SID, 0, a.slice(0, 2))).toEqual({ status: 'appended', offset: end(a.slice(0, 2)) })
  expect(store.append('mac', SID, 0, a.slice(0, 2))).toEqual({ status: 'skipped', offset: end(a.slice(0, 2)) })
  expect(store.append('mac', SID, end(a.slice(0, 1)), a.slice(1))).toEqual({ status: 'appended', offset: end(a) })
  expect(store.append('mac', SID, end(a) + 10, [entry(9)])).toEqual({ status: 'resend', offset: end(a) })
  expect(store.read('mac', SID)).toBe(jl(a))
  expect(store.offset('mac', SID)).toBe(end(a))
  expect(new TranscriptStore(store.dir, { clock: manualClock() }).offset('mac', SID)).toBe(end(a))
})

test('a misaligned overlap archives the copy and asks for a resend from zero', () => {
  const { store, clock } = make()
  store.append('mac', SID, 0, ['{"a":1}', '{"b":2}'])
  expect(store.append('mac', SID, 3, ['{"zzzzzzzzz":1}'])).toEqual({ status: 'resend', offset: 0 })
  expect(existsSync(join(store.dir, 'mac', `${SID}.${String(clock.now())}.jsonl`))).toBe(true)
  expect(store.offset('mac', SID)).toBe(0)
  store.append('mac', SID, 0, ['{"c":1}'])
  store.append('mac', SID, 0, ['{"d":1}'], true)
  expect(readFileSync(join(store.dir, 'mac', `${SID}.${String(clock.now())}-1.jsonl`), 'utf8')).toBe('{"c":1}\n')
})

test('the session and machine byte caps report full and stay full after a restart', () => {
  const { store } = make({ maxSessionBytes: 20, maxMachineBytes: 30 })
  expect(store.append('mac', SID, 0, ['{"a":11111}']).status).toBe('appended')
  expect(store.append('mac', SID, 12, ['{"b":22222}'])).toEqual({ status: 'full' })
  expect(store.append('mac', SID2, 0, ['{"c":1}']).status).toBe('appended')
  expect(store.append('mac', SID2, 8, ['{"d":3333}'])).toEqual({ status: 'full' })
  expect(store.append('srv', SID2, 0, ['{"d":3333}']).status).toBe('appended')
  expect(new TranscriptStore(store.dir, { clock: manualClock(), maxMachineBytes: 30 }).append('mac', SID2, 8, ['{"d":3333}'])).toEqual({ status: 'full' })
})

test('a reset archives the old copy and starts fresh', () => {
  const { store, clock } = make()
  store.append('mac', SID, 0, ['{"old":1}', '{"old":2}'])
  clock.advance(5)
  expect(store.append('mac', SID, 0, ['{"new":1}'], true)).toEqual({ status: 'appended', offset: Buffer.byteLength('{"new":1}\n') })
  expect(store.read('mac', SID)).toBe('{"new":1}\n')
  expect(readFileSync(join(store.dir, 'mac', `${SID}.${String(clock.now())}.jsonl`), 'utf8')).toBe('{"old":1}\n{"old":2}\n')
})

test('archived copies of a session count towards its size cap', () => {
  const { store, clock } = make({ maxSessionBytes: 30 })
  expect(store.append('mac', SID, 0, ['{"a":11111111111}']).status).toBe('appended')
  clock.advance(5)
  expect(store.append('mac', SID, 0, ['{"b":22222222222}'], true).status).toBe('full')
})

test('an async read returns the same text as the sync read and nothing for an unknown copy', async () => {
  const { store } = make()
  store.append('mac', SID, 0, [entry(1), entry(2)])
  expect(await store.readAsync('mac', SID)).toBe(store.read('mac', SID))
  expect(await store.readAsync('mac', SID2)).toBeUndefined()
  expect(await store.readAsync('mac', '../x')).toBeUndefined()
})

test('an omitted placeholder advances the source offset by the raw bytes it stands for', () => {
  const { store } = make()
  const placeholder = JSON.stringify({ type: 'scherff-omitted', bytes: 5_000_000 })
  expect(sourceBytes(placeholder)).toBe(5_000_001)
  const extra = '{"type":"scherff-omitted","bytes":3,"x":1}'
  expect(sourceBytes(extra)).toBe(Buffer.byteLength(extra) + 1)
  expect(store.append('mac', SID, 0, ['{"a":1}', placeholder]).status).toBe('appended')
  expect(store.offset('mac', SID)).toBe(8 + 5_000_001)
  expect(store.append('mac', SID, 8 + 5_000_001, ['{"b":2}'])).toEqual({ status: 'appended', offset: 8 + 5_000_001 + 8 })
  expect(store.append('mac', SID, 8, [placeholder, '{"b":2}']).status).toBe('skipped')
})

test('a copy longer than its sidecar is cut back to the recorded length', () => {
  const { store } = make()
  store.append('mac', SID, 0, ['{"a":1}'])
  const file = store.path('mac', SID) ?? ''
  appendFileSync(file, '{"torn":')
  const again = new TranscriptStore(store.dir, { clock: manualClock() })
  expect(again.append('mac', SID, 8, ['{"b":2}']).status).toBe('appended')
  expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n{"b":2}\n')
})

test('a copy shorter than its sidecar starts over', () => {
  const { store } = make()
  store.append('mac', SID, 0, ['{"a":1}', '{"b":2}'])
  writeFileSync(store.path('mac', SID) ?? '', '')
  expect(new TranscriptStore(store.dir, { clock: manualClock() }).offset('mac', SID)).toBe(0)
})

test('path traversal attempts are rejected and nothing is written', () => {
  const root = tmpRoot(cleanups)
  const store = new TranscriptStore(join(root, 'transcripts'), { clock: manualClock() })
  const bad: [string, string][] = [
    ['..', SID],
    ['mac', '..'],
    ['mac', '../../escape'],
    ['mac/x', SID],
    ['mac', 'a/b'],
    ['mac', 'x.y'],
    ['', SID],
    ['mac', ''],
    ['mac', '%2e%2e'],
    ['mac', 'a\\b'],
  ]
  for (const [machine, session] of bad) {
    expect(validTranscriptKey(machine, session)).toBe(false)
    expect(store.append(machine, session, 0, ['{"a":1}'])).toEqual({ status: 'invalid' })
    expect(store.path(machine, session)).toBeUndefined()
    expect(store.offset(machine, session)).toBeUndefined()
  }
  expect(readdirSync(root)).toEqual([])
})

const aged = (store: TranscriptStore, machine: string, session: string, days: number, now: number): void => {
  const seconds = (now - days * 24 * 60 * 60 * 1000) / 1000
  utimesSync(store.path(machine, session) ?? '', seconds, seconds)
}

test('the sweep removes copies untouched for the default 60 days and keeps younger ones', () => {
  const { store, clock } = make()
  store.append('mac', SID, 0, ['{"a":1}'])
  store.append('srv', SID2, 0, ['{"b":1}'])
  aged(store, 'mac', SID, 61, clock.now())
  aged(store, 'srv', SID2, 59, clock.now())
  expect(store.sweep()).toBe(1)
  expect(existsSync(store.path('mac', SID) ?? '')).toBe(false)
  expect(existsSync(join(store.dir, 'mac'))).toBe(false)
  expect(existsSync(store.path('srv', SID2) ?? '')).toBe(true)
  expect(store.offset('mac', SID)).toBe(0)
})

test('the sweep follows retention days and never removes anything when they are null', () => {
  const { store, clock } = make({ retentionDays: 7 })
  store.append('mac', SID, 0, ['{"a":1}'])
  aged(store, 'mac', SID, 8, clock.now())
  expect(store.retentionMs).toBe(7 * 24 * 60 * 60 * 1000)
  expect(store.sweep()).toBe(1)
  const forever = make({ retentionDays: null })
  forever.store.append('mac', SID, 0, ['{"a":1}'])
  aged(forever.store, 'mac', SID, 4000, forever.clock.now())
  expect(forever.store.retentionMs).toBeUndefined()
  expect(forever.store.sweep()).toBe(0)
  expect(existsSync(forever.store.path('mac', SID) ?? '')).toBe(true)
})

test('the sweep drops orphan sidecars once old and leaves archived copies to their own age', () => {
  const { store, clock } = make()
  store.append('mac', SID, 0, ['{"a":1}'])
  store.append('mac', SID, 0, ['{"b":1}'], true)
  const dir = join(store.dir, 'mac')
  const archive = readdirSync(dir).find((n) => n.endsWith('.jsonl') && n !== `${SID}.jsonl`) ?? ''
  const orphan = join(dir, 'ffffffff.offset')
  writeFileSync(orphan, '{}')
  const old = (clock.now() - 61 * 24 * 60 * 60 * 1000) / 1000
  utimesSync(orphan, old, old)
  utimesSync(join(dir, archive), old, old)
  expect(store.sweep()).toBe(1)
  expect(existsSync(orphan)).toBe(false)
  expect(existsSync(join(dir, archive))).toBe(false)
  expect(existsSync(store.path('mac', SID) ?? '')).toBe(true)
})

test('a missing directory is swept without error', () => {
  const { store } = make()
  mkdirSync(join(store.dir, '..'), { recursive: true })
  expect(store.sweep()).toBe(0)
})
