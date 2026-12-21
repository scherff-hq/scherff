import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AgentState, SessionTable } from '../src/index'
import { PriceList, type PricesConfig } from '../src/cost/price-list'
import { readChunk, TranscriptCost } from '../src/cost/transcript-cost'
import { ManualClock } from './support/core'
import { cleanupDirs, hookEvent, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const cost = (input: number, output: number, cacheRead: number, cacheWrite: number, tiers: unknown[] = []) => ({
  input,
  output,
  cache_read: cacheRead,
  cache_write: cacheWrite,
  ...(tiers.length === 0 ? {} : { tiers }),
})

const FIXTURE = {
  anthropic: {
    id: 'anthropic',
    models: {
      'model-a': { id: 'model-a', cost: cost(0.1, 0.5, 0.01, 0.125) },
      'model-t': {
        id: 'model-t',
        cost: cost(0.1, 0.5, 0.01, 0.125, [{ ...cost(0.5, 2.5, 0.05, 0.625), tier: { type: 'context', size: 100_000 } }, { input: 'bad' }]),
      },
      'model-bad': { id: 'model-bad', cost: { input: 'x' } },
      'model-none': { id: 'model-none' },
    },
  },
  other: { models: { 'model-other': { cost: cost(9, 9, 9, 9) } } },
}

const URL_OK = 'https://prices.example/api.json'
const config = (over: Partial<PricesConfig> = {}): PricesConfig => ({ url: URL_OK, refreshHours: 24, ...over })

function priceRig(over: { config?: Partial<PricesConfig>; hasApi?: boolean; fail?: boolean } = {}) {
  const home = tempDir()
  const clock = new ManualClock()
  const calls: string[] = []
  const errors: unknown[] = []
  const state = { fail: over.fail ?? false }
  const fetchFn = ((url: string) => {
    calls.push(url)
    return state.fail ? Promise.reject(new Error('offline')) : Promise.resolve(new Response(JSON.stringify(FIXTURE)))
  }) as unknown as typeof fetch
  const make = () =>
    new PriceList({ home, config: config(over.config), fetch: fetchFn, clock, hasApi: () => over.hasApi ?? true, onError: (e) => errors.push(e) })
  return { home, clock, calls, errors, state, make, list: make() }
}

const msg = (id: string, model: string, usage: object, at = '2026-12-01T10:00:00.000Z') =>
  JSON.stringify({ type: 'assistant', timestamp: at, message: { id, model, usage } }) + '\n'

const usage = (input: number, output: number, read: number, write: number, write1h = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: write,
  cache_creation: { ephemeral_1h_input_tokens: write1h, ephemeral_5m_input_tokens: write - write1h },
})

async function pricedList() {
  const rig = priceRig()
  await rig.list.refresh()
  return rig.list
}

function transcript(): { dir: string; path: string; subagents: string } {
  const dir = tempDir()
  const path = join(dir, 'sess.jsonl')
  const subagents = join(dir, 'sess', 'subagents')
  mkdirSync(subagents, { recursive: true })
  return { dir, path, subagents }
}

describe('price list', () => {
  test('reads the provider, tiers and skips malformed entries', async () => {
    const list = await pricedList()
    expect(list.priceOf('anthropic', 'model-a')).toEqual({ input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, tiers: [] })
    expect(list.priceOf('anthropic', 'model-t')?.tiers).toEqual([{ above: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }])
    expect(list.priceOf('anthropic', 'model-bad')).toBeUndefined()
    expect(list.priceOf('anthropic', 'model-none')).toBeUndefined()
    expect(list.priceOf('anthropic', 'model-other')).toBeUndefined()
    expect(list.priceOf('anthropic', 'constructor')).toBeUndefined()
  })

  test('a date or context suffix falls back to the plain id and an exact id wins', async () => {
    const list = await pricedList()
    expect(list.priceOf('anthropic', 'model-a-20251101')).toBe(list.priceOf('anthropic', 'model-a'))
    expect(list.priceOf('anthropic', 'model-a[1m]')).toBe(list.priceOf('anthropic', 'model-a'))
    expect(list.priceOf('anthropic', 'model-a-20251101[1m]')).toBe(list.priceOf('anthropic', 'model-a'))
    expect(list.priceOf('anthropic', 'model-zzz-20251101')).toBeUndefined()
  })

  test('prices survive an offline start', async () => {
    const rig = priceRig()
    await rig.list.refresh()
    const file = JSON.parse(readFileSync(join(rig.home, 'prices.json'), 'utf8')) as { kinds: Record<string, unknown> }
    expect(Object.keys(file.kinds)).toEqual(['anthropic'])
    rig.state.fail = true
    const restarted = rig.make()
    expect(restarted.priceOf('anthropic', 'model-a')?.input).toBe(0.1)
    rig.clock.advance(25 * 3_600_000)
    await restarted.refresh()
    expect(restarted.priceOf('anthropic', 'model-a')?.input).toBe(0.1)
  })

  test('a failed fetch is retried later and reported once', async () => {
    const rig = priceRig({ fail: true })
    await rig.list.refresh()
    await rig.list.refresh()
    expect(rig.calls).toHaveLength(1)
    expect(rig.errors).toHaveLength(1)
    rig.clock.advance(901_000)
    await rig.list.refresh()
    expect(rig.calls).toHaveLength(2)
    expect(rig.errors).toHaveLength(1)
    rig.state.fail = false
    rig.clock.advance(901_000)
    await rig.list.refresh()
    expect(rig.list.priceOf('anthropic', 'model-a')).toBeDefined()
    await rig.list.refresh()
    expect(rig.calls).toHaveLength(3)
  })

  test('a fresh cache is not fetched again until the refresh time', async () => {
    const rig = priceRig()
    await rig.list.refresh()
    rig.clock.advance(23 * 3_600_000)
    await rig.list.refresh()
    expect(rig.calls).toHaveLength(1)
    rig.clock.advance(2 * 3_600_000)
    await rig.list.refresh()
    expect(rig.calls).toHaveLength(2)
  })

  test('no request without a url or without an API account', async () => {
    const off = priceRig({ config: { url: null } })
    await off.list.refresh()
    const none = priceRig({ hasApi: false })
    await none.list.refresh()
    expect(off.calls).toEqual([])
    expect(none.calls).toEqual([])
  })

  test('an answer without a known provider keeps the old prices and counts as a failure', async () => {
    const rig = priceRig()
    await rig.list.refresh()
    const broken = new PriceList({
      home: rig.home,
      config: config(),
      fetch: (() => Promise.resolve(new Response('{"x":1}'))) as unknown as typeof fetch,
      clock: rig.clock,
      hasApi: () => true,
      onError: (e) => rig.errors.push(e),
    })
    rig.clock.advance(25 * 3_600_000)
    await broken.refresh()
    expect(broken.priceOf('anthropic', 'model-a')?.input).toBe(0.1)
    expect(rig.errors).toHaveLength(1)
  })
})

describe('transcript cost', () => {
  test("matches Claude Code's own figure", async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-a', usage(2, 276, 12148, 6348)) + msg('m2', 'model-a', usage(2, 41, 18496, 716)))
    writeFileSync(join(t.subagents, 'agent-a.jsonl'), msg('m3', 'model-a', usage(2, 84, 0, 11823)) + msg('m4', 'model-a', usage(2, 81, 11823, 687)))
    const found = new TranscriptCost(await pricedList()).read(t.path, 0)
    expect(found?.usd).toBeCloseTo(0.00311322, 6)
    expect(found?.tokens).toBe(2 + 276 + 12148 + 6348 + 2 + 41 + 18496 + 716 + 2 + 84 + 11823 + 2 + 81 + 11823 + 687)
  })

  test('nested folders under subagents count too', async () => {
    const t = transcript()
    mkdirSync(join(t.subagents, 'workflows', 'w1'), { recursive: true })
    writeFileSync(t.path, '')
    writeFileSync(join(t.subagents, 'workflows', 'w1', 'agent-b.jsonl'), msg('m1', 'model-a', usage(1000, 0, 0, 0)))
    expect(new TranscriptCost(await pricedList()).read(t.path, 0)?.tokens).toBe(1000)
  })

  test('repeated lines of one message count once, the last one winning', async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-a', usage(1000, 1, 0, 0)) + msg('m1', 'model-a', usage(1000, 500, 0, 0)))
    const reader = new TranscriptCost(await pricedList())
    expect(reader.read(t.path, 0)?.tokens).toBe(1500)
    appendFileSync(t.path, msg('m1', 'model-a', usage(1000, 900, 0, 0)))
    expect(reader.read(t.path, 0)?.tokens).toBe(1900)
  })

  test('a message above a tier uses the tier price', async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-t', usage(50_000, 1000, 60_000, 0)))
    const found = new TranscriptCost(await pricedList()).read(t.path, 0)
    expect(found?.usd).toBeCloseTo((50_000 * 0.5 + 1000 * 2.5 + 60_000 * 0.05) / 1e6, 9)
  })

  test('a message at or below the tier edge uses the base price', async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-t', usage(100_000, 1000, 0, 0)))
    expect(new TranscriptCost(await pricedList()).read(t.path, 0)?.usd).toBeCloseTo((100_000 * 0.1 + 1000 * 0.5) / 1e6, 9)
  })

  test('one hour cache writes cost twice the input price', async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-a', usage(0, 0, 0, 1000, 400)))
    expect(new TranscriptCost(await pricedList()).read(t.path, 0)?.usd).toBeCloseTo((600 * 0.125 + 400 * 0.1 * 2) / 1e6, 12)
  })

  test('messages before since are not counted', async () => {
    const t = transcript()
    writeFileSync(
      t.path,
      msg('m1', 'model-a', usage(1000, 0, 0, 0), '2026-12-01T10:00:00.000Z') + msg('m2', 'model-a', usage(200, 0, 0, 0), '2026-12-01T12:00:00.000Z'),
    )
    const reader = new TranscriptCost(await pricedList())
    expect(reader.read(t.path, Date.parse('2026-12-01T11:00:00.000Z'))?.tokens).toBe(200)
    expect(reader.read(t.path, Date.parse('2026-12-01T13:00:00.000Z'))).toBeUndefined()
  })

  test('an unknown model gives tokens without dollars', async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0)) + msg('m2', 'mystery', usage(500, 0, 0, 0)))
    const found = new TranscriptCost(await pricedList()).read(t.path, 0)
    expect(found).toEqual({ tokens: 1500 })
  })

  test('before any price list the tokens are still counted', () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0)))
    expect(new TranscriptCost(priceRig().list).read(t.path, 0)).toEqual({ tokens: 1000 })
  })

  test('zero token placeholder messages are ignored', async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', '<synthetic>', usage(0, 0, 0, 0)) + msg('m2', 'model-a', usage(10, 0, 0, 0)))
    expect(new TranscriptCost(await pricedList()).read(t.path, 0)?.usd).toBeCloseTo(0.000001, 12)
  })

  test('reading again reads only the appended bytes', async () => {
    const t = transcript()
    const first = msg('m1', 'model-a', usage(1000, 0, 0, 0))
    writeFileSync(t.path, first)
    const offsets: number[] = []
    const reader = new TranscriptCost(await pricedList(), (path, from, length) => {
      offsets.push(from)
      return readChunk(path, from, length)
    })
    reader.read(t.path, 0)
    appendFileSync(t.path, msg('m2', 'model-a', usage(500, 0, 0, 0)))
    expect(reader.read(t.path, 0)?.tokens).toBe(1500)
    expect(offsets).toEqual([0, Buffer.byteLength(first)])
    reader.read(t.path, 0)
    expect(offsets).toHaveLength(2)
  })

  test('a half written last line is read next time', async () => {
    const t = transcript()
    const whole = msg('m2', 'model-a', usage(500, 0, 0, 0))
    writeFileSync(t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0)) + whole.slice(0, 40))
    const reader = new TranscriptCost(await pricedList())
    expect(reader.read(t.path, 0)?.tokens).toBe(1000)
    appendFileSync(t.path, whole.slice(40))
    expect(reader.read(t.path, 0)?.tokens).toBe(1500)
  })

  test('a file that shrinks is read from its start again', async () => {
    const t = transcript()
    writeFileSync(t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0)) + msg('m2', 'model-a', usage(1000, 0, 0, 0)))
    const reader = new TranscriptCost(await pricedList())
    expect(reader.read(t.path, 0)?.tokens).toBe(2000)
    writeFileSync(t.path, msg('m9', 'model-a', usage(70, 0, 0, 0)))
    expect(reader.read(t.path, 0)?.tokens).toBe(70)
  })

  test('a missing transcript gives nothing', async () => {
    const t = transcript()
    expect(new TranscriptCost(await pricedList()).read(join(t.dir, 'none.jsonl'), 0)).toBeUndefined()
  })
})

describe('session table cost', () => {
  const API = new Map([['api1', 'anthropic' as const]])

  async function rig() {
    const t = transcript()
    const state = new AgentState(join(tempDir(), 'state.json'))
    const clock = new ManualClock()
    clock.t = Date.parse('2026-12-01T09:00:00.000Z')
    const options = {
      state,
      projectsDir: join(tempDir(), 'p'),
      clock,
      cost: { transcripts: new TranscriptCost(await pricedList()), apiKind: (id: string) => API.get(id) },
    }
    return { t, state, clock, table: new SessionTable(options), options }
  }

  const stop = (r: Awaited<ReturnType<typeof rig>>) =>
    r.table.applyHook(hookEvent({ tag: 't1', hook_event_name: 'Stop', session_id: 'sess', cwd: '/x', transcript_path: r.t.path }))

  test('a session on an API connection carries its cost from where it started', async () => {
    const r = await rig()
    writeFileSync(
      r.t.path,
      msg('m1', 'model-a', usage(1000, 0, 0, 0), '2026-12-01T08:00:00.000Z') + msg('m2', 'model-a', usage(300, 0, 0, 0), '2026-12-01T09:30:00.000Z'),
    )
    r.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'api1' })
    r.table.applyHook(hookEvent({ tag: 't1', hook_event_name: 'SessionStart', session_id: 'sess', cwd: '/x', transcript_path: r.t.path }))
    expect(r.state.accountSince('sess')).toBe(r.clock.t)
    expect(stop(r)?.cost?.tokens).toBe(300)
    appendFileSync(r.t.path, msg('m3', 'model-a', usage(100, 0, 0, 0), '2026-12-01T09:40:00.000Z'))
    expect(stop(r)?.cost?.tokens).toBe(400)
  })

  test('a subscription session carries no cost', async () => {
    const r = await rig()
    writeFileSync(r.t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0), '2026-12-01T09:30:00.000Z'))
    r.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'default' })
    expect(stop(r)?.cost).toBeUndefined()
  })

  test('switching away from the connection drops the cost', async () => {
    const r = await rig()
    writeFileSync(r.t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0), '2026-12-01T09:30:00.000Z'))
    r.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'api1' })
    expect(stop(r)?.cost?.tokens).toBe(1000)
    r.table.onBridgeGone('t1')
    r.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'default' })
    expect(stop(r)?.cost).toBeUndefined()
  })

  test('a switch to the connection counts from the switch time', async () => {
    const r = await rig()
    writeFileSync(r.t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0), '2026-12-01T09:30:00.000Z'))
    r.state.setAccountForSession('sess', 'default', Date.parse('2026-12-01T09:00:00.000Z'))
    r.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'default' })
    stop(r)
    r.clock.t = Date.parse('2026-12-01T10:00:00.000Z')
    r.state.setAccountForSession('sess', 'api1', r.clock.t)
    appendFileSync(r.t.path, msg('m2', 'model-a', usage(200, 0, 0, 0), '2026-12-01T10:30:00.000Z'))
    r.table.onBridgeGone('t1')
    expect(r.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'api1' }).cost?.tokens).toBe(200)
  })

  test('the cost reaches the panel again after an agent restart', async () => {
    const r = await rig()
    writeFileSync(r.t.path, msg('m1', 'model-a', usage(1000, 0, 0, 0), '2026-12-01T09:30:00.000Z'))
    r.table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'api1' })
    stop(r)
    mkdirSync(join(r.options.projectsDir, '-x'), { recursive: true })
    copyFileSync(r.t.path, join(r.options.projectsDir, '-x', 'sess.jsonl'))
    const restarted = new SessionTable(r.options)
    const hello = restarted.onBridgeHello({ tag: 't1', cwd: '/x', account: 'api1' })
    expect(hello.cost?.tokens).toBe(1000)
  })
})
