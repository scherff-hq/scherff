import { SQL } from 'bun'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import { newUlid, openStore, retentionConfigSchema } from '../../src/index'
import type { Clock, RetentionConfig, Store } from '../../src/index'

interface FakeClock extends Clock {
  advance(ms: number): void
  set(ms: number): void
}

function fakeClock(start = 1_700_000_000_000): FakeClock {
  let now = start
  return {
    now: () => now,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>)
    },
    advance: (ms) => {
      now += ms
    },
    set: (ms) => {
      now = ms
    },
  }
}

export interface StoreEnv {
  kind: 'sqlite' | 'postgres'
  url: string
  home: string
  clock: FakeClock
  open(retention?: Partial<RetentionConfig>, alarmRunsDays?: number | null): Promise<Store>
}

const scopes = new AsyncLocalStorage<object>()
;(globalThis as Record<symbol, unknown>)[Symbol.for('scherff.testScope')] = scopes

const pgUrl = process.env.SCHERFF_TEST_PG_URL
const PG_TIMEOUT_MS = 20_000
const requirePg = process.env.SCHERFF_REQUIRE_PG === '1'

async function withEnv(kind: StoreEnv['kind'], fn: (env: StoreEnv) => Promise<void>): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), 'sh-'))
  const opened: Store[] = []
  let admin: SQL | undefined
  let dbName: string | undefined
  let url = `sqlite:${join(home, 'hub.db')}`
  if (kind === 'postgres' && pgUrl !== undefined) {
    dbName = `scherff_t_${newUlid(Date.now()).toLowerCase()}`
    admin = new SQL(pgUrl)
    await admin.unsafe(`create database "${dbName}"`)
    const parsed = new URL(pgUrl)
    parsed.pathname = `/${dbName}`
    url = parsed.toString()
  }
  const clock = fakeClock()
  const env: StoreEnv = {
    kind,
    url,
    home,
    clock,
    open: async (retention, alarmRunsDays) => {
      const store = await openStore({
        url,
        home,
        clock,
        retention: retentionConfigSchema.parse({ ...retention }),
        ...(alarmRunsDays === undefined ? {} : { alarmRunsDays }),
      })
      opened.push(store)
      return store
    },
  }
  try {
    await scopes.run({}, () => fn(env))
  } finally {
    for (const store of opened) await store.close().catch(() => undefined)
    if (admin !== undefined && dbName !== undefined) {
      await admin.unsafe(`drop database if exists "${dbName}" with (force)`)
      await admin.close()
    }
    rmSync(home, { recursive: true, force: true })
  }
}

export function eachStore(name: string, fn: (env: StoreEnv) => Promise<void>, timeoutMs?: number): void {
  test(`${name} [sqlite]`, () => withEnv('sqlite', fn), timeoutMs)
  if (pgUrl !== undefined) {
    test(`${name} [postgres]`, () => withEnv('postgres', fn), timeoutMs ?? PG_TIMEOUT_MS)
  } else if (requirePg) {
    test(`${name} [postgres]`, () => {
      throw new Error('SCHERFF_REQUIRE_PG=1 but SCHERFF_TEST_PG_URL is not set')
    })
  }
}
