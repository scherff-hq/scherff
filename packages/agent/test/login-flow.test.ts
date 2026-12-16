import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LOGIN_TIMEOUT_MS, PASTE_NEEDLE, VERIFY_TIMEOUT_MS, errorText } from '../src/index'
import { nth } from './support/exec'
import { CODE, ID, PANE, SESSION, URL, setupLogin, toAwaitingCode } from './support/login'
import { cleanupDirs } from './support/sessions'
import { flush } from './support/timer-clock'

afterEach(cleanupDirs)

const noSecrets = (errors: unknown[]) => {
  for (const e of errors) {
    const text = errorText(e)
    expect(text).not.toContain(URL)
    expect(text).not.toContain('s3cr3t')
    expect(text).not.toContain(CODE)
  }
}

describe('login relay', () => {
  test('every tmux call of the login goes to the dedicated socket', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com' })
    await toAwaitingCode(a)
    await a.manager.submitCode(CODE)
    expect(a.execs.length).toBeGreaterThan(2)
    expect(new Set(a.sockets)).toEqual(new Set(['tst-login']))
  })

  test('relays the current claude.ai login link', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com' })
    const url = 'https://claude.ai/oauth/authorize?z-X7JOlXwwjcWWEn08uOsi7wX3'
    a.manager.startLogin(a.events)
    await a.clock.advance(0)
    a.setPane(`Opening browser to sign in…\nIf the browser didn't open, visit:\n${url}\n${PASTE_NEEDLE} if prompted >`)
    await a.clock.advance(1_000)
    expect(a.manager.awaitingCode).toBe(true)
    expect(a.urls).toEqual([url])
  })

  test('waits for the paste prompt as well as the link before showing it', async () => {
    const a = setupLogin()
    a.manager.startLogin(a.events)
    await a.clock.advance(0)
    a.setPane(`visit: ${URL}\n`)
    await a.clock.advance(2_000)
    expect(a.urls).toEqual([])
    expect(a.manager.awaitingCode).toBe(false)
  })

  test('only an oauth authorize link counts as the login link', async () => {
    const a = setupLogin()
    a.manager.startLogin(a.events)
    await a.clock.advance(0)
    a.setPane(`See https://claude.com/docs for help\n${PASTE_NEEDLE} >`)
    await a.clock.advance(2_000)
    expect(a.urls).toEqual([])
    a.setPane(PANE)
    await a.clock.advance(1_000)
    expect(a.urls).toEqual([URL])
  })

  test('happy path: url relayed, code typed literally, account saved and onboarded', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com' })
    await toAwaitingCode(a)
    const created = nth(a.tmux('new-session'))
    expect(a.tmux('new-session')).toHaveLength(1)
    expect(created).toContain(SESSION)
    expect(created).toContain(`SCHERFF_DIR=${a.scherffHome}`)
    expect(created.slice(created.indexOf('env'))).toEqual([
      'env',
      '-u',
      'SCHERFF_TAG',
      `CLAUDE_CONFIG_DIR=${a.dir}`,
      'BROWSER=/usr/bin/true',
      '/bin/claude',
      'auth',
      'login',
      '--claudeai',
    ])
    expect(existsSync(join(a.dir, 'settings.json'))).toBe(true)
    expect(nth(a.tmux('capture-pane'))).toContain('-J')
    expect(a.urls).toEqual([URL])
    expect(a.manager.awaitingCode).toBe(true)

    await a.manager.submitCode(`  ${CODE}\n`)
    const keys = a.tmux('send-keys')
    expect(nth(keys, 0)).toEqual(['tmux', 'send-keys', '-t', SESSION, '-l', '--', CODE])
    expect(nth(keys, 1)).toEqual(['tmux', 'send-keys', '-t', SESSION, 'Enter'])

    await a.clock.advance(2_000)
    expect(a.configAccounts()).toEqual([{ id: ID, email: 'new@example.com' }])
    expect(a.done).toEqual([{ kind: 'saved', email: 'new@example.com' }])
    expect(a.tmux('kill-session')).toHaveLength(1)
    expect(a.logouts()).toEqual([])
    expect(a.auth.every((c) => c.tag === undefined)).toBe(true)
    expect(existsSync(a.dir)).toBe(true)
    expect(JSON.parse(readFileSync(join(a.dir, '.claude.json'), 'utf8'))).toMatchObject({ hasCompletedOnboarding: true })
    expect(a.manager.busy).toBe(false)
    expect(a.errors).toEqual([])
  })

  test('a code before the link is shown is not typed', async () => {
    const a = setupLogin()
    a.manager.startLogin(a.events)
    await a.clock.advance(1_000)
    await a.manager.submitCode(CODE)
    expect(a.tmux('send-keys')).toEqual([])
  })

  test('a code without a running login is ignored', async () => {
    const a = setupLogin()
    await a.manager.submitCode(CODE)
    expect(a.tmux('send-keys')).toEqual([])
  })

  test('a whitespace-only code is ignored and the flow keeps waiting', async () => {
    const a = setupLogin()
    await toAwaitingCode(a)
    await a.manager.submitCode('  \n ')
    expect(a.tmux('send-keys')).toEqual([])
    expect(a.manager.awaitingCode).toBe(true)
  })
})

describe('login timing', () => {
  test('no code within five minutes fails and cleans up', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com' })
    await toAwaitingCode(a)
    await a.clock.advance(LOGIN_TIMEOUT_MS)
    expect(a.done).toEqual([{ kind: 'failed' }])
    expect(a.tmux('kill-session')).toHaveLength(1)
    expect(a.logouts()).toEqual([a.dir])
    expect(existsSync(a.dir)).toBe(false)
    expect(existsSync(join(a.home, '.claude', 'settings.json'))).toBe(true)
    expect(a.configAccounts()).toEqual([])
    expect(a.manager.busy).toBe(false)
    await a.manager.submitCode(CODE)
    expect(a.tmux('send-keys')).toEqual([])
  })

  test('a late code still gets the full sixty seconds', async () => {
    const a = setupLogin()
    await toAwaitingCode(a)
    await a.clock.advance(270_000)
    await a.manager.submitCode(CODE)
    await a.clock.advance(VERIFY_TIMEOUT_MS - 2_000)
    expect(a.manager.busy).toBe(true)
    expect(a.done).toEqual([])
    await a.clock.advance(2_000)
    expect(a.done).toEqual([{ kind: 'failed' }])
    expect(existsSync(a.dir)).toBe(false)
    expect(a.configAccounts()).toEqual([])
  })

  test('an early code waits until the five minute limit', async () => {
    const a = setupLogin()
    await toAwaitingCode(a)
    await a.manager.submitCode(CODE)
    await a.clock.advance(LOGIN_TIMEOUT_MS - 4_000)
    expect(a.manager.busy).toBe(true)
    await a.clock.advance(4_000)
    expect(a.manager.busy).toBe(false)
    expect(a.done).toEqual([{ kind: 'failed' }])
  })

  test('timeout during capture-pane does not show the link', async () => {
    let release: () => void = () => undefined
    const a = setupLogin({ hold: { 'capture-pane': new Promise<void>((r) => (release = r)) } })
    a.setPane(PANE)
    a.manager.startLogin(a.events)
    await a.clock.advance(0)
    await a.clock.advance(LOGIN_TIMEOUT_MS)
    expect(a.manager.busy).toBe(false)
    release()
    await flush()
    expect(a.urls).toEqual([])
    expect(a.manager.awaitingCode).toBe(false)
  })

  test('timeout during new-session kills the session once it exists', async () => {
    let release: () => void = () => undefined
    const a = setupLogin({ hold: { 'new-session': new Promise<void>((r) => (release = r)) } })
    a.manager.startLogin(a.events)
    await a.clock.advance(LOGIN_TIMEOUT_MS)
    expect(a.manager.busy).toBe(false)
    const kills = a.tmux('kill-session').length
    release()
    await flush()
    expect(a.tmux('kill-session')).toHaveLength(kills + 1)
    expect(a.tmux('capture-pane')).toEqual([])
  })
})

describe('login failures', () => {
  test('stop during a login cleans up the session and dir, and a second stop does nothing', async () => {
    const a = setupLogin()
    await toAwaitingCode(a)
    await a.manager.stop()
    expect(a.tmux('kill-session')).toEqual([['tmux', 'kill-session', '-t', SESSION]])
    expect(a.logouts()).toEqual([a.dir])
    expect(existsSync(a.dir)).toBe(false)
    expect(a.manager.busy).toBe(false)
    await a.manager.stop()
    expect(a.tmux('kill-session')).toHaveLength(1)
  })

  test('the code is not leaked into errors when send-keys fails and the flow fails', async () => {
    const a = setupLogin({ loginEmail: 'new@example.com', sendKeysCode: 1 })
    await toAwaitingCode(a)
    await a.manager.submitCode(CODE)
    expect(a.done).toEqual([{ kind: 'failed' }])
    expect(existsSync(a.dir)).toBe(false)
    expect(a.configAccounts()).toEqual([])
    expect(a.errors.length).toBeGreaterThan(0)
    noSecrets(a.errors)
  })

  test('a second login while one runs is refused', async () => {
    const a = setupLogin()
    expect(a.manager.startLogin(a.events)).toBe(true)
    expect(a.manager.startLogin(a.events)).toBe(false)
    await a.clock.advance(0)
    expect(a.tmux('new-session')).toHaveLength(1)
  })

  test('an email already registered is rejected and the new dir removed', async () => {
    const a = setupLogin({ accounts: [{ id: 'eeee0000', email: 'Dup@example.com' }], loginEmail: 'dup@example.com' })
    await toAwaitingCode(a)
    await a.manager.submitCode(CODE)
    await a.clock.advance(2_000)
    expect(a.done).toEqual([{ kind: 'duplicate', email: 'dup@example.com' }])
    expect(a.logouts()).toEqual([a.dir])
    expect(existsSync(a.dir)).toBe(false)
    expect(a.configAccounts()).toEqual([{ id: 'eeee0000', email: 'Dup@example.com' }])
  })

  test('the default account email counts as already registered', async () => {
    const a = setupLogin({ defaultEmail: 'me@example.com', loginEmail: 'me@example.com' })
    await toAwaitingCode(a)
    await a.manager.submitCode(CODE)
    await a.clock.advance(2_000)
    expect(a.done).toEqual([{ kind: 'duplicate', email: 'me@example.com' }])
    expect(a.configAccounts()).toEqual([])
  })

  test('the login url never reaches the log', async () => {
    const a = setupLogin({ withOnError: false })
    const failing = {
      ...a.events,
      onUrl: () => Promise.reject(new Error('relay failed')),
    }
    a.manager.startLogin(failing)
    await a.clock.advance(0)
    a.setPane(PANE)
    await a.clock.advance(1_000)
    const log = readFileSync(join(a.scherffHome, 'daemon.log'), 'utf8')
    expect(log).toContain('relay failed')
    expect(log).not.toContain('claude.com')
    expect(log).not.toContain('s3cr3t')
    expect(a.done).toEqual([{ kind: 'failed' }])
    expect(existsSync(a.dir)).toBe(false)
  })

  test('a vanished login pane fails the flow', async () => {
    const a = setupLogin()
    a.manager.startLogin(a.events)
    await flush()
    a.setPane(null)
    await a.clock.advance(0)
    expect(a.done).toEqual([{ kind: 'failed' }])
    expect(a.manager.busy).toBe(false)
    expect(existsSync(a.dir)).toBe(false)
  })

  test('a tmux that cannot create the login session fails the flow', async () => {
    const a = setupLogin({ newSessionCode: 1 })
    a.manager.startLogin(a.events)
    await a.clock.advance(0)
    expect(a.done).toEqual([{ kind: 'failed' }])
    expect(a.manager.busy).toBe(false)
    expect(a.errors).toHaveLength(1)
  })
})
