import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { AccountEntry } from '../src/index'
import { listAccounts, provisionAccountDir, updateAccounts, writeApiKey } from '../src/accounts/accounts'
import { MODELS_FAIL_TTL_MS, MODELS_TTL_MS, ModelMonitor } from '../src/connections/model-monitor'
import { accountRoots } from './support/accounts'
import { ManualClock } from './support/core'
import { cleanupDirs } from './support/sessions'
import { put } from './support/toolkit'

afterEach(cleanupDirs)

const KEY = 'sk-ant-test-0000000000000000'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const list = (...ids: string[]) => json({ data: ids.map((id) => ({ id, display_name: id.toUpperCase() })), has_more: false })

type Answer = Response | (() => Response | Promise<Response>)

function rig(ids: string[] = ['c1']) {
  const entries: AccountEntry[] = ids.map((id) => ({ id, label: `Label ${id}`, api: { kind: 'anthropic' } }))
  const roots = accountRoots(entries)
  for (const id of ids) {
    const dir = provisionAccountDir(id, roots)
    writeApiKey(dir, KEY)
  }
  const clock = new ManualClock()
  const calls: string[] = []
  const keys: string[] = []
  const answers: Record<string, Answer[]> = {}
  const fetchFn = (async (url: string, init: { headers: Record<string, string> }) => {
    calls.push(url)
    keys.push(init.headers['x-api-key'] ?? '')
    const queue = answers[init.headers['x-api-key'] ?? ''] ?? []
    const next = queue.length > 1 ? queue.shift() : queue[0]
    return typeof next === 'function' ? next() : (next ?? list('m1')).clone()
  }) as unknown as typeof fetch
  const changes: number[] = []
  const errors: unknown[] = []
  const monitor = new ModelMonitor({
    accounts: () => listAccounts({ scherffHome: roots.scherffHome }),
    fetch: fetchFn,
    clock,
    onChange: () => changes.push(clock.now()),
    onError: (e) => errors.push(e),
  })
  const answerFor = (key: string, ...next: Answer[]) => {
    answers[key] = next
  }
  const answer = (...next: Answer[]) => {
    answerFor(KEY, ...next)
  }
  return { ...roots, clock, calls, keys, monitor, changes, errors, answer, answerFor }
}

describe('model monitor', () => {
  test('a connection added while a refresh runs is asked for in the same refresh', async () => {
    const r = rig()
    const gate = Promise.withResolvers<Response>()
    r.answer(() => gate.promise, list('m1'))
    const first = r.monitor.refresh()
    writeApiKey(provisionAccountDir('c2', r), 'sk-ant-test-second')
    updateAccounts(r.scherffHome, (all) => [...all, { id: 'c2', label: 'Second', api: { kind: 'anthropic' } }])
    const second = r.monitor.refresh(true)
    gate.resolve(list('m1'))
    await Promise.all([first, second])
    expect(r.monitor.get('c2').models).toHaveLength(1)
  })

  test('a new model appears after the refresh time', async () => {
    const r = rig()
    r.answer(list('m1'), list('m1', 'm2'))
    await r.monitor.refresh()
    expect(r.monitor.get('c1')).toEqual({ kind: 'anthropic', models: [{ id: 'm1', label: 'M1' }] })
    expect(r.changes).toHaveLength(1)
    r.clock.advance(MODELS_TTL_MS - 1)
    await r.monitor.refresh()
    expect(r.calls).toHaveLength(1)
    r.clock.advance(1)
    await r.monitor.refresh()
    expect(r.monitor.get('c1').models.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(r.changes).toHaveLength(2)
  })

  test('an unchanged list sends nothing', async () => {
    const r = rig()
    await r.monitor.refresh()
    r.clock.advance(MODELS_TTL_MS)
    await r.monitor.refresh()
    expect(r.calls).toHaveLength(2)
    expect(r.changes).toHaveLength(1)
  })

  test('a revoked key keeps the last models and carries the reason', async () => {
    const r = rig()
    r.answer(list('m1'), json({}, 401), list('m1'))
    await r.monitor.refresh()
    const previous = { id: 'm1', label: 'M1' }
    r.clock.advance(MODELS_TTL_MS)
    await r.monitor.refresh()
    expect(r.monitor.get('c1')).toEqual({ kind: 'anthropic', models: [previous], error: 'connection_key_rejected' })
    expect(r.changes).toHaveLength(2)
    r.clock.advance(MODELS_FAIL_TTL_MS - 1)
    await r.monitor.refresh()
    expect(r.calls).toHaveLength(2)
    r.clock.advance(1)
    await r.monitor.refresh()
    expect(r.calls).toHaveLength(3)
    expect(r.monitor.get('c1')).toEqual({ kind: 'anthropic', models: [previous] })
    expect(r.changes).toHaveLength(3)
  })

  test('one failing connection does not stop the others', async () => {
    const r = rig(['c1', 'c2'])
    put(join(r.scherffHome, 'accounts', 'c1', '.claude.json'), JSON.stringify({ primaryApiKey: 'sk-ant-test-1111111111111111' }))
    r.answerFor('sk-ant-test-1111111111111111', json({}, 403))
    await r.monitor.refresh()
    expect(r.monitor.get('c1').error).toBe('connection_key_rejected')
    expect(r.monitor.get('c2')).toEqual({ kind: 'anthropic', models: [{ id: 'm1', label: 'M1' }] })
  })

  test('a connection without its key reports the rejection and sends no request', async () => {
    const r = rig()
    put(join(r.scherffHome, 'accounts', 'c1', '.claude.json'), '{}')
    await r.monitor.refresh()
    expect(r.calls).toEqual([])
    expect(r.monitor.get('c1')).toEqual({ kind: 'anthropic', models: [], error: 'connection_key_rejected' })
  })

  test('a connection removed while its refresh runs does not come back', async () => {
    const r = rig()
    let release: () => void = () => undefined
    r.answer(
      () =>
        new Promise<Response>((resolve) => {
          release = () => {
            resolve(list('m1'))
          }
        }),
    )
    const running = r.monitor.refresh()
    await Promise.resolve()
    updateAccounts(r.scherffHome, () => [])
    release()
    await running
    expect(r.monitor.get('c1').models).toEqual([])
    expect(r.changes).toHaveLength(0)
  })

  test('two refreshes at the same time share one run', async () => {
    const r = rig()
    await Promise.all([r.monitor.refresh(), r.monitor.refresh(true)])
    expect(r.calls).toHaveLength(1)
  })

  test('retries asked for while one is queued share that run and skip healthy lists', async () => {
    const r = rig(['c1', 'c2'])
    put(join(r.scherffHome, 'accounts', 'c1', '.claude.json'), JSON.stringify({ primaryApiKey: 'sk-ant-test-1111111111111111' }))
    r.answerFor('sk-ant-test-1111111111111111', json({}, 403))
    const restoring = Array.from({ length: 5 }, () => r.monitor.refresh(false, true))
    await Promise.all(restoring)
    expect(r.keys.filter((key) => key !== KEY)).toHaveLength(2)
    expect(r.keys.filter((key) => key === KEY)).toHaveLength(1)
    await r.monitor.refresh(false, true)
    expect(r.calls).toHaveLength(4)
  })

  test('seed fills a connection and a forced refresh asks again', async () => {
    const r = rig()
    r.monitor.seed('c1', [{ id: 'm9', label: 'Nine' }])
    expect(r.monitor.get('c1').models).toEqual([{ id: 'm9', label: 'Nine' }])
    await r.monitor.refresh()
    expect(r.calls).toHaveLength(0)
    await r.monitor.refresh(true)
    expect(r.calls).toHaveLength(1)
    expect(r.monitor.get('c1').models.map((m) => m.id)).toEqual(['m1'])
  })

  test('the key never reaches an error', async () => {
    const r = rig()
    r.answer(json({}, 401))
    await r.monitor.refresh()
    expect(JSON.stringify(r.monitor.get('c1'))).not.toContain(KEY)
    expect(JSON.stringify(r.errors)).not.toContain(KEY)
  })
})
