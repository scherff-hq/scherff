import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Exec, ExecOptions } from '../src/index'
import { Keychain, type KeychainDeps } from '../src/accounts/keychain'

interface Call {
  cmd: string[]
  options: ExecOptions | undefined
}
import { rejection } from './support/exec'

let dir = ''
let root = ''
let calls: Call[] = []

const record =
  (code: number): Exec =>
  (cmd, options) => {
    calls.push({ cmd, options })
    return Promise.resolve({ code, out: '' })
  }

const keychainWith = (over: Partial<KeychainDeps> = {}): Keychain =>
  new Keychain({ security: record(0), realHome: join(dir, 'real'), timeoutMs: 10_000, platform: 'darwin', ...over })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sh-keychain-'))
  root = join(dir, 'acct')
  mkdirSync(join(root, 'home', 'Library', 'Keychains'), { recursive: true })
  calls = []
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('account keychain', () => {
  test('creates the account keychain with the account HOME and a timeout on every call', async () => {
    await keychainWith().create(root)
    expect(calls.map((c) => c.cmd.slice(0, 2))).toEqual([
      ['security', 'create-keychain'],
      ['security', 'set-keychain-settings'],
      ['security', 'list-keychains'],
      ['security', 'default-keychain'],
    ])
    expect(calls.every((c) => c.options?.env?.HOME === join(root, 'home') && c.options.timeoutMs === 10_000)).toBe(true)
    expect(calls.every((c) => c.cmd.includes('-s') === (c.cmd[1] === 'list-keychains' || c.cmd[1] === 'default-keychain'))).toBe(true)
    expect(statSync(join(root, 'keychain.pass')).mode & 0o777).toBe(0o600)
  })

  test('unlock uses the stored password with the account HOME', async () => {
    const keychain = keychainWith()
    await keychain.create(root)
    calls = []
    await keychain.unlock(root)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.cmd.slice(0, 2)).toEqual(['security', 'unlock-keychain'])
    expect(calls[0]?.options?.env?.HOME).toBe(join(root, 'home'))
    expect(calls[0]?.options?.timeoutMs).toBe(10_000)
  })

  test('never runs security with the real HOME', async () => {
    expect(await rejection(keychainWith({ realHome: join(root, 'home') }).create(root))).toBe('refusing to run security with the real home')
    writeFileSync(join(root, 'keychain.pass'), 'x')
    expect(await rejection(keychainWith({ realHome: join(root, 'home') }).unlock(root))).toBe('refusing to run security with the real home')
    expect(calls).toEqual([])
  })

  test('a failing call is an error naming the subcommand; linux does nothing', async () => {
    writeFileSync(join(root, 'keychain.pass'), 'x')
    expect(await rejection(keychainWith({ security: record(1) }).unlock(root))).toContain('unlock-keychain')
    calls = []
    await keychainWith({ platform: 'linux' }).create(root)
    await keychainWith({ platform: 'linux' }).unlock(root)
    expect(calls).toEqual([])
  })
})
