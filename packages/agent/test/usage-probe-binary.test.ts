import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { createUsageProbe } from '../src/main'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const account = { id: 'default', isDefault: true }

describe('usage probe binary', () => {
  test('a fresh home without claude-path resolves claude from PATH', async () => {
    const home = tempDir()
    const seen: string[] = []
    const probe = createUsageProbe(
      home,
      join(home, 'self'),
      (_account, bin) => {
        seen.push(bin)
        return Promise.resolve(undefined)
      },
      () => '/usr/local/bin/claude',
    )
    await probe(account)
    expect(seen).toEqual(['/usr/local/bin/claude'])
  })

  test('a configured claude-path wins over PATH', async () => {
    const home = tempDir()
    const claude = join(home, 'claude')
    writeFileSync(claude, '#!/bin/sh\n', { mode: 0o755 })
    writeFileSync(join(home, 'claude-path'), `${claude}\n`)
    const seen: string[] = []
    const probe = createUsageProbe(
      home,
      join(home, 'self'),
      (_account, bin) => {
        seen.push(bin)
        return Promise.resolve(undefined)
      },
      () => '/usr/local/bin/claude',
    )
    await probe(account)
    expect(seen).toEqual([claude])
  })

  test('no claude anywhere gives a handled undefined without throwing', async () => {
    const home = tempDir()
    let called = false
    const probe = createUsageProbe(
      home,
      join(home, 'self'),
      () => {
        called = true
        return Promise.resolve(undefined)
      },
      () => null,
      tempDir(),
    )
    expect(await probe(account)).toBeUndefined()
    expect(called).toBe(false)
  })
})
