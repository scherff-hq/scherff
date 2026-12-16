import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, rmSync } from 'node:fs'
import { afterEach, expect, test } from 'bun:test'
import '../../packages/core/test/support/stores'
import { cleanupDirs, shortDir, tempDir } from '../../packages/agent/test/support/sessions'

const scopes = (globalThis as Record<symbol, AsyncLocalStorage<object> | undefined>)[Symbol.for('scherff.testScope')]

afterEach(cleanupDirs)

test('a late cleanup in one test scope leaves the dirs of another scope and of the shared list alone', async () => {
  if (scopes === undefined) throw new Error('test scopes are not registered')
  const outside = tempDir()
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let first = ''
  const late = scopes.run({}, async () => {
    first = shortDir()
    await gate
    cleanupDirs()
  })
  const second = await scopes.run({}, async () => {
    const dir = tempDir()
    release()
    await late
    return dir
  })
  expect(existsSync(first)).toBe(false)
  expect(existsSync(second)).toBe(true)
  expect(existsSync(outside)).toBe(true)
  rmSync(second, { recursive: true, force: true })
})
