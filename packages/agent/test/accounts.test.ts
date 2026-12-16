import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  SHARED_ENTRIES,
  accountEnv,
  authLogout,
  AUTH_STATUS_TIMEOUT_MS,
  authStatus,
  claudeBin,
  listAccounts,
  markOnboarded,
  provisionAccountDir,
  realClaudeBin,
  updateAccounts,
  withEnv,
  type Account,
  type ExecOptions,
} from '../src/index'
import { accountRoots, writeAgentConfig } from './support/accounts'
import { argv, execOf, nth, rejection } from './support/exec'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const DEFAULT: Account = { id: 'default', isDefault: true }

function recorder(reply: { code: number; out: string; timedOut?: true }) {
  const calls: { cmd: string[]; options: ExecOptions | undefined }[] = []
  const exec = (cmd: string[], options?: ExecOptions) => {
    calls.push({ cmd, options })
    return Promise.resolve(reply)
  }
  return { calls, exec }
}

describe('account list', () => {
  test('listAccounts ignores other providers', () => {
    const { scherffHome, home } = accountRoots([
      { id: 'a1b2c3d4', email: 'a@example.com' },
      { id: 'default', provider: 'gemini', email: 'b@example.com' },
      { id: 'e5f6a7b8', provider: 'gemini' },
    ])
    expect(listAccounts({ home, scherffHome }).map((a) => a.id)).toEqual(['default', 'a1b2c3d4'])
  })

  test('puts the default first and then the configured accounts', () => {
    const { scherffHome, home } = accountRoots([{ id: 'a1b2c3d4', email: 'x@example.com' }])
    const list = listAccounts({ home, scherffHome })
    expect(list[0]).toEqual({ id: 'default', isDefault: true })
    expect(list[1]).toEqual({ id: 'a1b2c3d4', email: 'x@example.com', dir: join(scherffHome, 'accounts', 'a1b2c3d4'), isDefault: false })
    expect(list).toHaveLength(2)
  })

  test('has only the default without configured accounts', () => {
    const { scherffHome, home } = accountRoots()
    expect(listAccounts({ home, scherffHome })).toEqual([DEFAULT])
  })

  test('an account without an email has no email key', () => {
    const { scherffHome } = accountRoots([{ id: 'a1b2c3d4' }])
    expect(listAccounts({ scherffHome })[1]).toEqual({ id: 'a1b2c3d4', dir: join(scherffHome, 'accounts', 'a1b2c3d4'), isDefault: false })
  })
})

describe('provisionAccountDir', () => {
  test('creates exactly the shared symlinks in a 0700 dir and is idempotent', () => {
    const { scherffHome, home } = accountRoots()
    const dir = provisionAccountDir('a1b2c3d4', { home, scherffHome })
    expect(dir).toBe(join(scherffHome, 'accounts', 'a1b2c3d4'))
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    const check = () => {
      expect(readdirSync(dir).sort()).toEqual([...SHARED_ENTRIES].sort())
      for (const name of SHARED_ENTRIES) {
        expect(lstatSync(join(dir, name)).isSymbolicLink()).toBe(true)
        expect(readlinkSync(join(dir, name))).toBe(join(home, '.claude', name))
      }
    }
    check()
    provisionAccountDir('a1b2c3d4', { home, scherffHome })
    check()
    expect(existsSync(join(dir, '.claude.json'))).toBe(false)
  })

  test('gives a machine that never ran Claude real folders behind the links', () => {
    const { scherffHome, home } = accountRoots()
    const dir = provisionAccountDir('a1b2c3d4', { home, scherffHome })
    writeFileSync(join(dir, 'projects', 'transcript.jsonl'), '{}')
    expect(readFileSync(join(home, '.claude', 'projects', 'transcript.jsonl'), 'utf8')).toBe('{}')
  })

  test('repoints a link that points elsewhere', () => {
    const { scherffHome, home } = accountRoots()
    const dir = provisionAccountDir('a1b2c3d4', { home, scherffHome })
    const other = tempDir()
    provisionAccountDir('a1b2c3d4', { home: other, scherffHome })
    expect(readlinkSync(join(dir, 'settings.json'))).toBe(join(other, '.claude', 'settings.json'))
  })
})

describe('account environment', () => {
  test('the default has no config dir and others set it', () => {
    expect(accountEnv(DEFAULT)).toEqual({ CLAUDE_CONFIG_DIR: undefined })
    expect(accountEnv({ id: 'a', dir: '/x/a', isDefault: false })).toEqual({ CLAUDE_CONFIG_DIR: '/x/a' })
  })

  test('withEnv deletes keys set to undefined', () => {
    expect(withEnv({ A: '1', B: '2' }, { A: undefined, C: '3' })).toEqual({ B: '2', C: '3' })
  })
})

describe('authStatus', () => {
  test('parses a logged in answer and strips SCHERFF_TAG', async () => {
    process.env.SCHERFF_TAG = 'abc'
    const out = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'x@example.com', subscriptionType: 'max' })
    const { calls, exec } = recorder({ code: 0, out })
    const status = await authStatus({ id: 'a', dir: '/x/a', isDefault: false }, exec)
    delete process.env.SCHERFF_TAG
    expect(status).toEqual({ loggedIn: true, email: 'x@example.com', subscriptionType: 'max' })
    expect(nth(calls).cmd).toEqual(['claude', 'auth', 'status', '--json'])
    expect(nth(calls).options?.env?.CLAUDE_CONFIG_DIR).toBe('/x/a')
    expect(nth(calls).options?.env).not.toHaveProperty('SCHERFF_TAG')
    expect(nth(calls).options?.discardStderr).toBe(true)
  })

  test('asks with a timeout and reports an answer that never came', async () => {
    const { calls, exec } = recorder({ code: 137, out: '', timedOut: true })
    const reported: string[] = []
    const status = await authStatus(DEFAULT, exec, 'claude', (message) => reported.push(message))
    expect(status).toEqual({ loggedIn: false })
    expect(nth(calls).options?.timeoutMs).toBe(AUTH_STATUS_TIMEOUT_MS)
    expect(reported).toEqual([`claude auth status did not answer within ${String(AUTH_STATUS_TIMEOUT_MS)} ms`])
  })

  test('the default account deletes an inherited CLAUDE_CONFIG_DIR and uses the given binary', async () => {
    process.env.CLAUDE_CONFIG_DIR = '/inherited'
    const { calls, exec } = recorder({ code: 1, out: '{}' })
    await authStatus(DEFAULT, exec, '/real/claude')
    delete process.env.CLAUDE_CONFIG_DIR
    expect(nth(calls).options?.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(argv([nth(calls).cmd])[0]).toBe('/real/claude')
  })

  test('exit code 1 means logged out', async () => {
    const { exec } = recorder({ code: 1, out: '{"loggedIn":false,"authMethod":"none"}' })
    expect(await authStatus(DEFAULT, exec)).toEqual({ loggedIn: false })
  })

  test('garbage output and a failing exec mean logged out', async () => {
    expect(
      await authStatus(
        DEFAULT,
        execOf(() => ({ code: 0, out: 'nope' })),
      ),
    ).toEqual({ loggedIn: false })
    const failing = () => Promise.reject(new Error('x'))
    expect(await authStatus(DEFAULT, failing)).toEqual({ loggedIn: false })
  })
})

describe('authLogout', () => {
  test('never targets the default account', async () => {
    const { calls, exec } = recorder({ code: 0, out: '' })
    expect(await rejection(authLogout(DEFAULT, exec))).toContain('default account')
    expect(calls).toEqual([])
  })

  test('runs the logout in the account dir with a timeout and no tag', async () => {
    const { calls, exec } = recorder({ code: 0, out: '' })
    await authLogout({ id: 'a', dir: '/x/a', isDefault: false }, exec, '/b/claude')
    expect(nth(calls).cmd).toEqual(['/b/claude', 'auth', 'logout'])
    expect(nth(calls).options?.env?.CLAUDE_CONFIG_DIR).toBe('/x/a')
    expect(nth(calls).options?.timeoutMs).toBe(30_000)
  })

  test('a failing logout throws', async () => {
    const { exec } = recorder({ code: 2, out: '' })
    expect(await rejection(authLogout({ id: 'a', dir: '/x/a', isDefault: false }, exec))).toContain('exited 2')
  })
})

describe('claude binary', () => {
  test('realClaudeBin throws when claude-path is missing and reads an executable path', () => {
    const { scherffHome } = accountRoots()
    expect(() => realClaudeBin(scherffHome)).toThrow()
    writeFileSync(join(scherffHome, 'claude-path'), '/bin/sh\n')
    expect(realClaudeBin(scherffHome)).toBe('/bin/sh')
  })

  test('claudeBin falls back to the plain name', () => {
    const { scherffHome } = accountRoots()
    const userHome = tempDir()
    expect(claudeBin(scherffHome, userHome)).toBe('claude')
    writeFileSync(join(scherffHome, 'claude-path'), '/bin/sh\n')
    expect(claudeBin(scherffHome, userHome)).toBe('/bin/sh')
  })
})

describe('updateAccounts', () => {
  test('keeps other config fields and the file mode', () => {
    const dir = tempDir()
    const file = writeAgentConfig(dir, [], { reposDir: '/r/repos' })
    updateAccounts(dir, (list) => [...list, { id: 'x', email: 'e@example.com' }])
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    expect(saved.reposDir).toBe('/r/repos')
    expect(saved.token).toBe('t')
    expect(saved.accounts).toEqual([{ id: 'x', email: 'e@example.com' }])
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })
})

describe('markOnboarded', () => {
  test('keeps the account fields and copies the theme of the default login', () => {
    const { scherffHome, home } = accountRoots()
    const dir = join(scherffHome, 'accounts', 'n')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ theme: 'light', hasCompletedOnboarding: true }))
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'n@example.com' }, userID: 'u1' }))
    markOnboarded(dir, home)
    const saved: unknown = JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8'))
    expect(saved).toEqual({ oauthAccount: { emailAddress: 'n@example.com' }, userID: 'u1', hasCompletedOnboarding: true, theme: 'light' })
  })

  test('an account that already completed onboarding is left alone', () => {
    const { scherffHome, home } = accountRoots()
    const dir = join(scherffHome, 'accounts', 'n')
    mkdirSync(dir, { recursive: true })
    const own = JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark' })
    writeFileSync(join(dir, '.claude.json'), own)
    markOnboarded(dir, home)
    expect(readFileSync(join(dir, '.claude.json'), 'utf8')).toBe(own)
  })

  test('its own theme wins over the default theme and a missing default file is fine', () => {
    const { scherffHome, home } = accountRoots()
    const dir = join(scherffHome, 'accounts', 'n')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ theme: 'dark' }))
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ theme: 'light' }))
    markOnboarded(dir, home)
    expect(JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8'))).toEqual({ theme: 'dark', hasCompletedOnboarding: true })
    const bare = join(scherffHome, 'accounts', 'm')
    mkdirSync(bare, { recursive: true })
    markOnboarded(bare, join(home, 'missing'))
    expect(JSON.parse(readFileSync(join(bare, '.claude.json'), 'utf8'))).toEqual({ hasCompletedOnboarding: true })
  })
})
