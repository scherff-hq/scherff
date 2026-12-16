import { describe, expect, test } from 'bun:test'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { findAccount, isSelf, shouldBridge, takeAccountFlag } from '../src/index'
import { cleanupDirs, shortDir } from './support/sessions'
import { allAccounts, homeAccount, workAccount } from './support/wrapper'
import { afterEach } from 'bun:test'

afterEach(cleanupDirs)

describe('shouldBridge', () => {
  test('bridges interactive launches', () => {
    expect(shouldBridge([])).toBe(true)
    expect(shouldBridge(['--resume', 'abc'])).toBe(true)
    expect(shouldBridge(['-n', 'x'])).toBe(true)
    expect(shouldBridge(['-n', 'logs'])).toBe(true)
  })

  test('skips non-interactive flags', () => {
    for (const flag of ['-p', '--print', '--bg', '--version', '-h']) expect(shouldBridge([flag])).toBe(false)
    expect(shouldBridge(['-p', 'hi'])).toBe(false)
  })

  test('skips cloud, teleport and new subcommands', () => {
    expect(shouldBridge(['--cloud'])).toBe(false)
    expect(shouldBridge(['--teleport', 'x'])).toBe(false)
    expect(shouldBridge(['upgrade'])).toBe(false)
    expect(shouldBridge(['gateway'])).toBe(false)
    expect(shouldBridge(['--tools', 'upgrade'])).toBe(true)
  })

  test('skips subcommands', () => {
    expect(shouldBridge(['attach', 'x'])).toBe(false)
    expect(shouldBridge(['mcp', 'list'])).toBe(false)
    expect(shouldBridge(['--model', 'opus', 'plugin', 'list'])).toBe(false)
  })
})

describe('isSelf', () => {
  test('compares real paths so a symlink to the wrapper is the wrapper', () => {
    const dir = shortDir()
    const real = join(dir, 'wrapper.ts')
    writeFileSync(real, '')
    const link = join(dir, 'link')
    symlinkSync(real, link)
    expect(isSelf(link, real)).toBe(true)
    expect(isSelf(real, real)).toBe(true)
  })

  test('a different file or a missing path is not the wrapper', () => {
    const dir = shortDir()
    const real = join(dir, 'wrapper.ts')
    const other = join(dir, 'claude')
    writeFileSync(real, '')
    writeFileSync(other, '')
    mkdirSync(join(dir, 'sub'))
    expect(isSelf(other, real)).toBe(false)
    expect(isSelf(join(dir, 'missing'), real)).toBe(false)
  })
})

describe('account flag', () => {
  test('consumes --account and --account=value only', () => {
    expect(takeAccountFlag(['--account', '-n', 'x'])).toEqual({ argv: ['-n', 'x'], flag: true })
    expect(takeAccountFlag(['--account=2', '--resume', 'abc'])).toEqual({ argv: ['--resume', 'abc'], flag: '2' })
    expect(takeAccountFlag(['--account='])).toEqual({ argv: [], flag: true })
    expect(takeAccountFlag(['-p', 'hi'])).toEqual({ argv: ['-p', 'hi'] })
    expect(takeAccountFlag(['--', '--account'])).toEqual({ argv: ['--', '--account'] })
  })

  test('space form consumes only a valid index or a known email', () => {
    expect(takeAccountFlag(['--account', '2', '-n', 'x'], allAccounts)).toEqual({ argv: ['-n', 'x'], flag: '2' })
    expect(takeAccountFlag(['--account', 'work@corp.com'], allAccounts)).toEqual({ argv: [], flag: 'work@corp.com' })
    expect(takeAccountFlag(['--account', '9'], allAccounts)).toEqual({ argv: ['9'], flag: true })
    expect(takeAccountFlag(['--account', 'fix the bug'], allAccounts)).toEqual({ argv: ['fix the bug'], flag: true })
    expect(takeAccountFlag(['--account', 'h2'], allAccounts)).toEqual({ argv: ['h2'], flag: true })
  })

  test('findAccount by index, email or id', () => {
    expect(findAccount(allAccounts, '2')).toBe(workAccount)
    expect(findAccount(allAccounts, 'work@corp.com')).toBe(workAccount)
    expect(findAccount(allAccounts, 'h2')).toBe(homeAccount)
    expect(findAccount(allAccounts, '9')).toBeUndefined()
    expect(findAccount(allAccounts, 'x@y')).toBeUndefined()
  })
})
