import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AccountManager, LOGIN_TIMEOUT_MS, VERIFY_TIMEOUT_MS } from '../src/index'
import { writeAgentConfig } from './support/accounts'
import { CODE, ID, PREFIX, SESSION, setupLogin, toAwaitingCode, orphanDir } from './support/login'
import { cleanupDirs } from './support/sessions'
import { flush } from './support/timer-clock'

afterEach(cleanupDirs)

describe('account list and default state', () => {
  test('the default account is marked logged out only after a status check says so', async () => {
    const out = setupLogin()
    expect(out.manager.list()[0]).toEqual({ id: 'default', isDefault: true })
    await out.manager.refreshDefault()
    expect(out.manager.list()[0]).toEqual({ id: 'default', isDefault: true, loggedIn: false })
    const ok = setupLogin({ defaultEmail: 'me@example.com' })
    await ok.manager.refreshDefault()
    expect(ok.manager.list()[0]).toEqual({ id: 'default', isDefault: true, email: 'me@example.com' })
  })

  test('an unreadable agent config leaves only the default account and reports the error', () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }] })
    writeFileSync(join(a.scherffHome, 'agent.json'), '{ broken', { mode: 0o600 })
    expect(a.manager.list()).toEqual([{ id: 'default', isDefault: true }])
    expect(a.errors).toHaveLength(1)
  })
})

describe('account removal', () => {
  test('logs out, deletes the dir, the config entry and every stored reference', async () => {
    const a = setupLogin({
      accounts: [
        { id: 'eeee0000', email: 'p@example.com' },
        { id: 'ffff1111', email: 'q@example.com' },
      ],
    })
    a.state.setLastAccount('mac', 'eeee0000')
    a.state.setAccountForSession('s1', 'eeee0000', 1)
    a.state.setAccountForSession('s2', 'ffff1111', 1)
    const dir = join(a.scherffHome, 'accounts', 'eeee0000')
    expect(await a.manager.remove('eeee0000')).toBe('removed')
    expect(a.auth.map((c) => [c.cmd.slice(1), c.dir])).toEqual([[['auth', 'logout'], dir]])
    expect(existsSync(dir)).toBe(false)
    expect(a.configAccounts()).toEqual([{ id: 'ffff1111', email: 'q@example.com' }])
    const data = a.state.load()
    expect(data.lastAccounts).toEqual({})
    expect(data.sessionAccounts).toEqual({ s2: 'ffff1111' })
  })

  test('removing a connection does not call claude auth logout', async () => {
    const a = setupLogin({ accounts: [{ id: 'cccc0000', label: 'Work API', api: { kind: 'anthropic' } }] })
    const dir = join(a.scherffHome, 'accounts', 'cccc0000')
    writeFileSync(join(dir, '.claude.json'), '{"primaryApiKey":"sk-ant-test-0000000000000000"}')
    expect(await a.manager.remove('cccc0000')).toBe('removed')
    expect(a.auth).toEqual([])
    expect(existsSync(dir)).toBe(false)
    expect(a.configAccounts()).toEqual([])
  })

  test('keeps the account when the logout fails', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }], logoutCode: 1 })
    a.state.setLastAccount('mac', 'eeee0000')
    expect(await a.manager.remove('eeee0000')).toBe('logout_failed')
    expect(existsSync(join(a.scherffHome, 'accounts', 'eeee0000'))).toBe(true)
    expect(a.configAccounts()).toEqual([{ id: 'eeee0000', email: 'p@example.com' }])
    expect(a.state.lastAccount('mac')).toBe('eeee0000')
    expect(a.errors).toHaveLength(1)
  })

  test('never removes the default account or an unknown id and never logs out for them', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }] })
    expect(await a.manager.remove('default')).toBe('missing')
    expect(await a.manager.remove('nope')).toBe('missing')
    expect(a.auth).toEqual([])
  })

  test('a second removal of the same account while one runs is refused', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }] })
    const first = a.manager.remove('eeee0000')
    expect(await a.manager.remove('eeee0000')).toBe('missing')
    expect(await first).toBe('removed')
  })
})

describe('login cancel', () => {
  test('cancel cleans up like a failure and reports cancelled once', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com' })
    await toAwaitingCode(a)
    expect(a.manager.flowId).toBe(ID)
    expect(await a.manager.cancelLogin(ID)).toBe(true)
    await flush()
    expect(a.tmux('kill-session')).toEqual([['tmux', 'kill-session', '-t', SESSION]])
    expect(a.logouts()).toEqual([a.dir])
    expect(a.dirExists()).toBe(false)
    expect(a.configAccounts()).toEqual([])
    expect(a.manager.busy).toBe(false)
    expect(a.done).toEqual([{ kind: 'cancelled' }])
    await a.manager.submitCode(CODE)
    expect(a.tmux('send-keys')).toEqual([])
    await a.clock.advance(LOGIN_TIMEOUT_MS)
    expect(a.done).toEqual([{ kind: 'cancelled' }])
    expect(a.errors).toEqual([])
  })

  test('a logout that hangs during cancel does not keep the next login waiting', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com', logoutHangs: true })
    await toAwaitingCode(a)
    void a.manager.cancelLogin(ID)
    await flush()
    expect(a.manager.busy).toBe(false)
    expect(a.tmux('kill-session')).toEqual([['tmux', 'kill-session', '-t', SESSION]])
  })

  test('cancel while verifying the code never saves the account', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com' })
    await toAwaitingCode(a)
    await a.manager.submitCode(CODE)
    await a.manager.cancelLogin(ID)
    await a.clock.advance(VERIFY_TIMEOUT_MS)
    expect(a.configAccounts()).toEqual([])
    expect(a.dirExists()).toBe(false)
    expect(a.done).toEqual([{ kind: 'cancelled' }])
  })

  test('cancel while the default login state is refreshed never saves the account', async () => {
    let release: () => void = () => undefined
    const holdDefaultStatus = new Promise<void>((r) => (release = r))
    const a = setupLogin({ loginEmail: 'new@example.com', holdDefaultStatus })
    await toAwaitingCode(a)
    await a.manager.submitCode(CODE)
    await a.clock.advance(2_000)
    await a.manager.cancelLogin(ID)
    release()
    await flush()
    expect(a.configAccounts()).toEqual([])
    expect(a.dirExists()).toBe(false)
    expect(a.done).toEqual([{ kind: 'cancelled' }])
  })

  test('cancel without a running login does nothing', async () => {
    const a = setupLogin()
    expect(await a.manager.cancelLogin(ID)).toBe(false)
    expect(a.done).toEqual([])
    expect(a.tmux('kill-session')).toEqual([])
  })

  test('a stale cancel id never cancels a newer login', async () => {
    const a = setupLogin({ ids: ['0ld0ld00', 'n3wn3w00'] })
    await toAwaitingCode(a)
    expect(await a.manager.cancelLogin('0ld0ld00')).toBe(true)
    await flush()
    expect(a.manager.busy).toBe(false)
    await toAwaitingCode(a)
    expect(a.manager.flowId).toBe('n3wn3w00')
    const kills = a.tmux('kill-session').length
    expect(await a.manager.cancelLogin('0ld0ld00')).toBe(false)
    expect(a.manager.busy).toBe(true)
    expect(a.tmux('kill-session')).toHaveLength(kills)
  })
})

describe('startup cleanup', () => {
  test('kills leftover login sessions of this prefix and removes unknown account dirs', async () => {
    const a = setupLogin({
      accounts: [{ id: 'eeee0000', email: 'p@example.com' }],
      sessions: `${PREFIX}login-dead\n${PREFIX}abcd1234\nscherff-login-theirs\n`,
    })
    const orphan = orphanDir(a, 'orph0001')
    await a.manager.cleanupOrphans()
    const kill = ['tmux', 'kill-session', '-t', `${PREFIX}login-dead`]
    expect(a.tmux('kill-session')).toEqual([kill, kill])
    const killed = a.execs.flatMap((cmd, i) => (cmd[1] === 'kill-session' ? [a.sockets[i]] : []))
    expect(killed).toEqual([`${PREFIX}login`, undefined])
    expect(a.auth.map((c) => [c.cmd[2], c.dir])).toEqual([['logout', orphan]])
    expect(existsSync(orphan)).toBe(false)
    expect(existsSync(join(a.scherffHome, 'accounts', 'eeee0000'))).toBe(true)
  })

  test('orphan cleanup keeps provider account folders', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }] })
    const gemini = orphanDir(a, 'aaaa1111')
    const manager = new AccountManager({
      exec: () => Promise.resolve({ code: 0, out: '' }),
      state: a.state,
      scherffHome: a.scherffHome,
      home: a.home,
      bin: '/bin/claude',
      tmuxPrefix: PREFIX,
      knownIds: () => ['aaaa1111'],
      onError: () => undefined,
    })
    await manager.cleanupOrphans()
    expect(existsSync(gemini)).toBe(true)
    expect(a.logouts()).toEqual([])
  })

  test('a binary resolved lazily is looked up again for each login call', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }] })
    const bins: string[] = []
    let bin = 'claude'
    const manager = new AccountManager({
      exec: (cmd) => {
        bins.push(cmd[0] ?? '')
        return Promise.resolve({ code: 0, out: '' })
      },
      state: a.state,
      scherffHome: a.scherffHome,
      home: a.home,
      bin: () => bin,
      tmuxPrefix: PREFIX,
      onError: () => undefined,
    })
    orphanDir(a, 'bbbb2222')
    await manager.cleanupOrphans()
    bin = '/home/dev/.local/bin/claude'
    orphanDir(a, 'cccc3333')
    await manager.cleanupOrphans()
    expect(bins.filter((b) => b.endsWith('claude'))).toEqual(['claude', '/home/dev/.local/bin/claude'])
  })

  test('keeps account dirs when agent.json is missing', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }], sessions: `${PREFIX}login-dead\n` })
    rmSync(join(a.scherffHome, 'agent.json'))
    await a.manager.cleanupOrphans()
    const kill = ['tmux', 'kill-session', '-t', `${PREFIX}login-dead`]
    expect(a.tmux('kill-session')).toEqual([kill, kill])
    const killed = a.execs.flatMap((cmd, i) => (cmd[1] === 'kill-session' ? [a.sockets[i]] : []))
    expect(killed).toEqual([`${PREFIX}login`, undefined])
    expect(a.auth).toEqual([])
    expect(existsSync(join(a.scherffHome, 'accounts', 'eeee0000'))).toBe(true)
  })

  test('keeps account dirs when agent.json cannot be read', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'p@example.com' }] })
    writeFileSync(join(a.scherffHome, 'agent.json'), '{ broken', { mode: 0o600 })
    await a.manager.cleanupOrphans()
    expect(a.auth).toEqual([])
    expect(existsSync(join(a.scherffHome, 'accounts', 'eeee0000'))).toBe(true)
  })
})

describe('onboarding repair', () => {
  test('logged in accounts without onboarding are repaired, logged out ones are left alone', () => {
    const a = setupLogin()
    const other = join(a.scherffHome, 'accounts', 'bbbb2222')
    mkdirSync(a.dir, { recursive: true })
    mkdirSync(other, { recursive: true })
    writeAgentConfig(a.scherffHome, [
      { id: ID, email: 'n@example.com' },
      { id: 'bbbb2222', email: 'o@example.com' },
    ])
    writeFileSync(join(a.dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'n@example.com' } }))
    writeFileSync(join(other, '.claude.json'), JSON.stringify({ userID: 'x' }))
    a.manager.repairOnboarding()
    expect((JSON.parse(readFileSync(join(a.dir, '.claude.json'), 'utf8')) as { hasCompletedOnboarding?: boolean }).hasCompletedOnboarding).toBe(true)
    expect((JSON.parse(readFileSync(join(other, '.claude.json'), 'utf8')) as { hasCompletedOnboarding?: boolean }).hasCompletedOnboarding).toBeUndefined()
  })
})
