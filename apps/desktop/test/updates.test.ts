import { expect, test } from 'bun:test'
import { createUpdates } from '../src/updates'
import type { PendingUpdate } from '../src/updates'

const ORIGIN = 'https://hub.example.test'

async function failureOf(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'no failure',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
}

function pendingUpdate(steps: string[]): PendingUpdate {
  return {
    download: () => Promise.resolve(void steps.push('download')),
    install: () => Promise.resolve(void steps.push('install')),
  }
}

test('a check with nothing newer reports current and stays not ready', async () => {
  const updates = createUpdates({ check: () => Promise.resolve(null), restart: () => Promise.resolve() })
  expect(await updates.check(ORIGIN)).toBe('current')
  expect(updates.ready()).toBe(false)
})

test('a check that finds an update downloads it, becomes ready and tells subscribers once', async () => {
  const steps: string[] = []
  const updates = createUpdates({ check: () => Promise.resolve(pendingUpdate(steps)), restart: () => Promise.resolve() })
  let told = 0
  updates.subscribe(() => {
    told += 1
  })
  expect(await updates.check(ORIGIN)).toBe('ready')
  expect(await updates.check(ORIGIN)).toBe('ready')
  expect(steps).toEqual(['download'])
  expect(told).toBe(1)
  expect(updates.ready()).toBe(true)
})

test('the check asks the source with the hub origin it was given', async () => {
  const origins: string[] = []
  const updates = createUpdates({
    check: (origin) => {
      origins.push(origin)
      return Promise.resolve(null)
    },
    restart: () => Promise.resolve(),
  })
  await updates.check(ORIGIN)
  expect(origins).toEqual([ORIGIN])
})

test('overlapping checks share one run', async () => {
  let calls = 0
  const updates = createUpdates({
    check: () => {
      calls += 1
      return Promise.resolve(null)
    },
    restart: () => Promise.resolve(),
  })
  await Promise.all([updates.check(ORIGIN), updates.check(ORIGIN)])
  expect(calls).toBe(1)
  await updates.check(ORIGIN)
  expect(calls).toBe(2)
})

test('a failed check rejects, stays not ready and can be retried', async () => {
  let fail = true
  const updates = createUpdates({
    check: () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve(null)),
    restart: () => Promise.resolve(),
  })
  expect(await failureOf(() => updates.check(ORIGIN))).toBe('offline')
  expect(updates.ready()).toBe(false)
  fail = false
  expect(await updates.check(ORIGIN)).toBe('current')
})

test('restart installs then restarts, and refuses when nothing was downloaded', async () => {
  const steps: string[] = []
  const updates = createUpdates({
    check: () => Promise.resolve(pendingUpdate(steps)),
    restart: () => {
      steps.push('restart')
      return Promise.resolve()
    },
  })
  expect(await failureOf(() => updates.restart())).toBe('no update is ready')
  await updates.check(ORIGIN)
  await updates.restart()
  expect(steps).toEqual(['download', 'install', 'restart'])
})
