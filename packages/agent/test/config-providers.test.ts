import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COMMAND_TIMEOUTS_MS } from '@scherff/protocol'
import { loadAgentConfig } from '../src/index'

const dirs: string[] = []
const base = { hubUrl: 'wss://hub.example/agent', machineId: 'mac', token: 't', name: 'Laptop' }
const gemini = { id: 'gemini', label: 'Gemini', cmd: ['gemini', '--acp'] }
const login = {
  cmd: ['gemini'],
  env: { NO_BROWSER: 'true' },
  urlPattern: 'https://\\S+',
  codePrompt: 'Enter the authorization code',
  successPattern: 'Logged in',
  failPattern: 'failed',
}

const load = (extra: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-cfgp-'))
  dirs.push(dir)
  const file = join(dir, 'agent.json')
  writeFileSync(file, JSON.stringify({ ...base, ...(extra as object) }), { mode: 0o600 })
  chmodSync(file, 0o600)
  return () => loadAgentConfig(dir)
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('provider config', () => {
  test('a provider gets its defaults and keeps what was set', () => {
    const config = load({ providers: [gemini] })()
    expect(config.providers).toEqual([{ ...gemini, approvalMode: 'default', resume: false, initTimeoutMs: 30_000 }])
    const full = {
      ...gemini,
      env: { A: 'b' },
      model: 'gemini-2.5-pro',
      approvalMode: 'autoEdit',
      resume: true,
      maxSessions: 2,
      initTimeoutMs: 1000,
      promptTimeoutMs: null,
    }
    expect(load({ providers: [full] })().providers).toEqual([full])
  })

  test('acp settings default in the schema and can be overridden', () => {
    expect(load({})().acp).toEqual({ flushMs: 1500, killMs: 5000, drainMs: 250, maxLineLength: 8_388_608, openDeadlineMs: 45_000, keepDays: 60 })
    expect(load({ acp: { flushMs: 200, killMs: 100, keepDays: null } })().acp).toEqual({
      flushMs: 200,
      killMs: 100,
      drainMs: 250,
      maxLineLength: 8_388_608,
      openDeadlineMs: 45_000,
      keepDays: null,
    })
  })

  test('the open deadline must stay below the hub launch and resume command timeouts', () => {
    expect(load({ acp: { openDeadlineMs: Math.min(COMMAND_TIMEOUTS_MS.launch, COMMAND_TIMEOUTS_MS.resume) } })).toThrow(/openDeadlineMs/)
    expect(load({ acp: { openDeadlineMs: COMMAND_TIMEOUTS_MS.launch - 1 } })().acp.openDeadlineMs).toBe(COMMAND_TIMEOUTS_MS.launch - 1)
  })

  test('yolo approval mode is refused', () => {
    expect(load({ providers: [{ ...gemini, approvalMode: 'yolo' }] })).toThrow(/approvalMode/)
  })

  test('provider ids must be unique and claude is reserved', () => {
    expect(load({ providers: [gemini, gemini] })).toThrow(/unique/)
    expect(load({ providers: [{ ...gemini, id: 'claude' }] })).toThrow(/reserved/)
  })

  test('a provider needs a non empty command and a plain id', () => {
    expect(load({ providers: [{ ...gemini, cmd: [] }] })).toThrow(/providers\.0\.cmd/)
    expect(load({ providers: [{ ...gemini, id: 'Bad Id' }] })).toThrow(/providers\.0\.id/)
    expect(load({ providers: [{ ...gemini, maxSessions: 0 }] })).toThrow(/maxSessions/)
  })

  test('the login block is validated and timeoutMs defaults to five minutes', () => {
    const config = load({ providers: [{ ...gemini, login }] })()
    expect(config.providers[0]?.login).toEqual({ ...login, timeoutMs: 300_000, firstScreenTimeoutMs: 30_000, answers: [] })
    expect(load({ providers: [{ ...gemini, login: { ...login, urlPattern: '(' } }] })).toThrow(/urlPattern/)
    expect(load({ providers: [{ ...gemini, login: { ...login, cmd: [] } }] })).toThrow(/login\.cmd/)
    expect(load({ providers: [{ ...gemini, login: { ...login, env: undefined } }] })).toThrow(/login\.env/)
  })

  test('login answers and the first screen wait are bounded', () => {
    const answer = { pattern: 'How', keys: ['Enter'] }
    const withLogin = (extra: object) => load({ providers: [{ ...gemini, login: { ...login, ...extra } }] })
    expect(withLogin({ answers: [answer], firstScreenTimeoutMs: 5000 })().providers[0]?.login?.answers).toEqual([answer])
    expect(withLogin({ answers: Array.from({ length: 9 }, () => answer) })).toThrow(/answers/)
    expect(withLogin({ answers: [{ ...answer, keys: [] }] })).toThrow(/keys/)
    expect(withLogin({ answers: [{ ...answer, keys: [''] }] })).toThrow(/keys/)
    expect(withLogin({ answers: [{ ...answer, keys: Array.from({ length: 9 }, () => 'Enter') }] })).toThrow(/keys/)
    expect(withLogin({ answers: [{ ...answer, pattern: '(' }] })).toThrow(/pattern/)
    expect(withLogin({ firstScreenTimeoutMs: 0 })).toThrow(/firstScreenTimeoutMs/)
    expect(withLogin({ firstScreenTimeoutMs: 600_001 })).toThrow(/firstScreenTimeoutMs/)
  })

  test('usage block and emailPattern are validated', () => {
    const parse = (extra: object) => load({ providers: [{ ...gemini, ...extra }] })()
    expect(parse({ usage: { cmd: ['agy', 'usage', '--json'], format: 'antigravity' } }).providers[0]?.usage?.timeoutMs).toBe(20_000)
    expect(() => parse({ usage: { cmd: ['x'], format: 'other' } })).toThrow()
    expect(parse({ login: { ...login, emailPattern: 'Logged in as (\\S+?)\\.?\\s*$' } }).providers[0]?.login?.emailPattern).toBeDefined()
    expect(() => parse({ login: { ...login, emailPattern: 'Logged in as \\S+' } })).toThrow('capturing group')
  })
  test('accounts block defaults and path rules', () => {
    const parse = (accounts: object) => load({ providers: [{ ...gemini, accounts }] })()
    expect(parse({ isolation: 'home' }).providers[0]?.accounts).toEqual({
      isolation: 'home',
      private: [],
      shared: [],
      envFromBestEffort: {},
      envFrom: {},
      keychainTimeoutMs: 10_000,
      envFromTimeoutMs: 10_000,
    })
    expect(() => parse({ isolation: 'home', private: ['../x'] })).toThrow()
    expect(() => parse({ isolation: 'home', private: ['/abs'] })).toThrow()
    expect(() => parse({ isolation: 'home', shared: ['.gemini/a'] })).toThrow('inside a private path')
    expect(parse({ isolation: 'home', private: ['.gemini'], shared: ['.gemini/a'] }).providers[0]?.accounts?.shared).toEqual(['.gemini/a'])
  })
})
