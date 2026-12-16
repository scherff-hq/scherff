import { afterEach, describe, expect, test } from 'bun:test'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { hookToken } from '../src/index'
import { cleanupDirs, shortDir } from './support/sessions'

afterEach(cleanupDirs)

describe('hookToken', () => {
  test('is created once per home, readable only by the owner, and the same on every read', () => {
    const home = shortDir()
    const first = hookToken(home)
    expect(first.length).toBeGreaterThanOrEqual(32)
    expect(hookToken(home)).toBe(first)
    expect(statSync(join(home, 'hook-token')).mode & 0o777).toBe(0o600)
  })

  test('differs between homes', () => {
    expect(hookToken(shortDir())).not.toBe(hookToken(shortDir()))
  })
})
