import { beforeEach, describe, expect, test } from 'bun:test'
import { pickLaunchAccount, promptAccount, setLocale } from '../src/index'
import { allAccounts as all, defaultAccount as def, homeAccount, neverPrompt as never, workAccount as work } from './support/wrapper'

beforeEach(() => {
  setLocale('en')
})

describe('pickLaunchAccount', () => {
  test('uses lastAccount without asking', async () => {
    const r = await pickLaunchAccount(['-n', 'x'], { lastAccount: 'h2', interactive: true }, all, never)
    expect(r).toEqual({ kind: 'account', account: homeAccount, argv: ['-n', 'x'], remember: false })
  })

  test('an API account is never taken from lastAccount, never remembered and never the fallback', async () => {
    const api = { id: 'a1', isDefault: false, dir: '/s/accounts/a1', label: 'Work key', api: { kind: 'anthropic' as const } }
    expect(await pickLaunchAccount([], { lastAccount: 'a1', interactive: false }, [def, api], never)).toEqual({
      kind: 'account',
      account: def,
      argv: [],
      remember: false,
    })
    expect(await pickLaunchAccount([], { interactive: true }, [def, api], () => Promise.resolve(api))).toEqual({
      kind: 'account',
      account: api,
      argv: [],
      remember: false,
    })
    expect(await pickLaunchAccount(['--account=a1'], { interactive: true }, [def, api], never)).toMatchObject({
      kind: 'account',
      account: api,
      remember: false,
    })
    expect(await pickLaunchAccount([], { interactive: false }, [api, def], never)).toEqual({ kind: 'account', account: def, argv: [], remember: false })
    expect(await pickLaunchAccount([], { interactive: false }, [api], never)).toEqual({ kind: 'cancelled' })
  })

  test('asks on a tty when lastAccount is missing or stale and remembers the choice', async () => {
    for (const lastAccount of [undefined, 'gone']) {
      const r = await pickLaunchAccount([], { lastAccount, interactive: true }, all, () => Promise.resolve(work))
      expect(r).toEqual({ kind: 'account', account: work, argv: [], remember: true })
    }
  })

  test('non-tty without lastAccount uses default', async () => {
    expect(await pickLaunchAccount([], { interactive: false }, all, never)).toEqual({ kind: 'account', account: def, argv: [], remember: false })
  })

  test('single account never asks', async () => {
    expect(await pickLaunchAccount([], { interactive: true }, [def], never)).toEqual({ kind: 'account', account: def, argv: [], remember: false })
  })

  test('print and subcommands use lastAccount or default without asking', async () => {
    expect(await pickLaunchAccount(['-p', 'hi'], { lastAccount: 'w1', interactive: true }, all, never)).toEqual({
      kind: 'account',
      account: work,
      argv: ['-p', 'hi'],
      remember: false,
    })
    expect(await pickLaunchAccount(['mcp', 'list'], { interactive: true }, all, never)).toEqual({
      kind: 'account',
      account: def,
      argv: ['mcp', 'list'],
      remember: false,
    })
  })

  test('--account asks even with lastAccount, --account=value selects directly', async () => {
    expect(await pickLaunchAccount(['--account'], { lastAccount: 'w1', interactive: true }, all, () => Promise.resolve(homeAccount))).toEqual({
      kind: 'account',
      account: homeAccount,
      argv: [],
      remember: true,
    })
    expect(await pickLaunchAccount(['--account=me@home.net', '-p', 'x'], { interactive: false }, all, never)).toEqual({
      kind: 'account',
      account: homeAccount,
      argv: ['-p', 'x'],
      remember: true,
    })
  })

  test('cancel and errors', async () => {
    const none = () => Promise.resolve(undefined)
    expect(await pickLaunchAccount(['--account'], { interactive: true }, all, none)).toEqual({ kind: 'cancelled' })
    expect((await pickLaunchAccount([], { interactive: true }, all, none)).kind).toBe('cancelled')
    expect(await pickLaunchAccount(['--account'], { interactive: false }, all, never)).toEqual({
      kind: 'error',
      message: 'scherff: --account without a value needs a terminal; use --account=<email-or-number>',
    })
    expect(await pickLaunchAccount(['--account=nobody'], { interactive: true }, all, never)).toEqual({
      kind: 'error',
      message: 'scherff: no account matches "nobody"',
    })
  })

  test('error messages follow the locale', async () => {
    setLocale('tr')
    const r = await pickLaunchAccount(['--account=nobody'], { interactive: true }, all, never)
    expect(r.kind).toBe('error')
    expect(r.kind === 'error' && r.message).not.toContain('no account matches')
  })
})

describe('pickLaunchAccount launcher rules', () => {
  test('inherited tag never asks: lastAccount, then default', async () => {
    expect(await pickLaunchAccount([], { interactive: true, launched: true }, all, never)).toEqual({ kind: 'account', account: def, argv: [], remember: false })
    expect(await pickLaunchAccount(['--account'], { interactive: true, launched: true, lastAccount: 'w1' }, all, never)).toEqual({
      kind: 'account',
      account: work,
      argv: [],
      remember: false,
    })
  })

  test('SCHERFF_ACCOUNT wins over flag and lastAccount and is not remembered', async () => {
    const forced = await pickLaunchAccount(['--account=1', '-n', 'x'], { interactive: true, launched: true, lastAccount: 'w1', forced: 'h2' }, all, never)
    expect(forced).toEqual({ kind: 'account', account: homeAccount, argv: ['-n', 'x'], remember: false })
    expect(await pickLaunchAccount([], { interactive: true, forced: 'gone' }, all, never)).toEqual({
      kind: 'error',
      message: 'scherff: SCHERFF_ACCOUNT "gone" is not a known account',
    })
  })

  test('space form selects, otherwise the token stays a prompt and the picker opens', async () => {
    expect(await pickLaunchAccount(['--account', '3'], { interactive: true }, all, never)).toEqual({
      kind: 'account',
      account: homeAccount,
      argv: [],
      remember: true,
    })
    expect(await pickLaunchAccount(['--account', 'hello'], { interactive: true }, all, () => Promise.resolve(work))).toEqual({
      kind: 'account',
      account: work,
      argv: ['hello'],
      remember: true,
    })
  })
})

describe('promptAccount', () => {
  test('lists emails, re-asks on empty or invalid input, returns choice', async () => {
    const out: string[] = []
    const input = ['', 'abc', '7', ' 3 ']
    const r = await promptAccount(all, { write: (text) => out.push(text), readLine: () => Promise.resolve(input.shift() ?? null) })
    expect(r).toBe(homeAccount)
    const text = out.join('')
    expect(text).toContain('Which account should open?')
    expect(text).toContain('1) ~/.claude')
    expect(text).toContain('2) Work@Corp.com')
    expect(text).toContain('3) me@home.net')
    expect(out.filter((chunk) => chunk.startsWith('Number (1-3)'))).toHaveLength(4)
  })

  test('marks an account that is not logged in', async () => {
    const out: string[] = []
    await promptAccount([{ ...work, loggedIn: false }], { write: (text) => out.push(text), readLine: () => Promise.resolve('1') })
    expect(out.join('')).toContain('1) Work@Corp.com (not logged in)')
  })

  test('end of input cancels', async () => {
    expect(await promptAccount(all, { write: () => undefined, readLine: () => Promise.resolve(null) })).toBeUndefined()
  })
})
