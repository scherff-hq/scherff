import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildLaunch, connectionEnv, setLocale, type Account, type SessionWiring } from '../src/index'
import { cleanupDirs } from './support/sessions'
import { runWrapper, wrapperRoot } from './support/wrapper'

beforeEach(() => {
  setLocale('en')
})
afterEach(cleanupDirs)

const wiring: SessionWiring = { bun: '/b', hookPath: '/h.ts', hookToken: 'tok', bridgePath: '/br.ts' }
const hubAccount = (kind: 'anthropic' | 'gemini' | 'openai', context?: number): Account => ({
  id: 'c1',
  dir: '/acc/c1',
  isDefault: false,
  api: { kind, hub: { base: 'https://hub.test/c' }, ...(context === undefined ? {} : { context }) },
})
const TOOLS = 'Bash,Read,Edit,Write,Glob,Grep'
const launch = (argv: string[], account: Account, env: Record<string, string> = {}) => buildLaunch(argv, account, { PATH: '/bin', ...env }, wiring, () => 'T')
const settingsOf = (args: string[]) =>
  JSON.parse(args[args.indexOf('--settings') + 1] ?? '') as { permissions?: unknown; hooks?: unknown; env?: Record<string, string>; apiKeyHelper?: unknown }

const CANCELLED = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_PROFILE',
  'ANTHROPIC_FEDERATION_RULE_ID',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_BETAS',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL',
  'CLAUDE_CODE_EXTRA_BODY',
]
const seeded = Object.fromEntries([...CANCELLED, 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].map((key) => [key, 'mine']))
const cancelled = Object.fromEntries(CANCELLED.map((key) => [key, undefined]))

const modelEnv = (id: string) => ({
  ANTHROPIC_MODEL: id,
  ANTHROPIC_DEFAULT_OPUS_MODEL: id,
  ANTHROPIC_DEFAULT_SONNET_MODEL: id,
  ANTHROPIC_DEFAULT_HAIKU_MODEL: id,
  ANTHROPIC_DEFAULT_FABLE_MODEL: id,
  CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
  CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
  API_TIMEOUT_MS: '600000',
})

describe('connectionEnv', () => {
  test('an openai connection with context and output gets every value', () => {
    expect(connectionEnv(hubAccount('openai'), { id: 'm1', context: 200_000, output: 16_000 })).toEqual({
      ...modelEnv('m1'),
      ...cancelled,
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: '200000',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '16000',
    })
  })

  test('the output limit is the smallest of 32000, the output and a quarter of the context', () => {
    const output = (context?: number, out?: number) =>
      connectionEnv(hubAccount('gemini'), { id: 'm', ...(context ? { context } : {}), ...(out ? { output: out } : {}) }).CLAUDE_CODE_MAX_OUTPUT_TOKENS
    expect(output()).toBe('32000')
    expect(output(1_000_000, 65_536)).toBe('32000')
    expect(output(32_770)).toBe('8192')
    expect(output(undefined, 4096)).toBe('4096')
  })

  test('without a known context no context value reaches claude, not even an inherited one', () => {
    const env = connectionEnv(hubAccount('openai'), { id: 'm1' })
    expect('CLAUDE_CODE_MAX_CONTEXT_TOKENS' in env).toBe(true)
    expect(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBeUndefined()
  })

  test('other accounts get nothing', () => {
    for (const account of [hubAccount('anthropic'), { id: 'a', dir: '/a', isDefault: false }, { id: 'default', isDefault: true }]) {
      expect(connectionEnv(account, { id: 'm1' })).toEqual({})
    }
  })
})

describe('buildLaunch for gemini and openai connections', () => {
  test('sets the model environment, the tool list and the permission mode', () => {
    const r = launch(['-n', 'x', '--model', 'm1'], hubAccount('openai'), { SCHERFF_MODEL_CONTEXT: '64000', SCHERFF_MODEL_OUTPUT: '20000' })
    expect(r.env).toMatchObject({
      ...modelEnv('m1'),
      ANTHROPIC_BASE_URL: 'https://hub.test/c/c1',
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: '64000',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '16000',
    })
    expect('SCHERFF_MODEL_CONTEXT' in r.env || 'SCHERFF_MODEL_OUTPUT' in r.env).toBe(false)
    expect('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC' in r.env).toBe(false)
    expect(r.args.slice(6)).toEqual(['-n', 'x', '--model', 'm1', '--tools', TOOLS])
    expect(settingsOf(r.args).permissions).toEqual({ defaultMode: 'default', disableAutoMode: 'disable' })
  })

  test('the session settings carry the same values so that no settings file can replace them', () => {
    const r = launch(['--model', 'm1'], hubAccount('openai'))
    expect(settingsOf(r.args).env).toEqual({
      ...modelEnv('m1'),
      ...Object.fromEntries(CANCELLED.map((key) => [key, ''])),
      ANTHROPIC_BASE_URL: 'https://hub.test/c/c1',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: '',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '32000',
    })
    expect(settingsOf(r.args).apiKeyHelper).toBe('')
  })

  test('values the user passed with --settings lose to the connection and other values stay', () => {
    const mine = JSON.stringify({ apiKeyHelper: '/mine', env: { ANTHROPIC_BASE_URL: 'http://mine', ANTHROPIC_MODEL: 'mine', FOO: 'bar' } })
    const settings = settingsOf(launch(['--settings', mine, '--model', 'm1'], hubAccount('openai')).args)
    expect(settings.env).toMatchObject({ ANTHROPIC_BASE_URL: 'https://hub.test/c/c1', ANTHROPIC_MODEL: 'm1', FOO: 'bar' })
    expect(settings.apiKeyHelper).toBe('')
  })

  test('inherited variables that would redirect the session are removed', () => {
    for (const argv of [
      ['--model', 'm1'],
      ['-p', 'hi', '--model', 'm1'],
    ]) {
      const r = launch(argv, hubAccount('openai'), seeded)
      expect(Object.keys(seeded).filter((key) => key in r.env)).toEqual([])
    }
  })

  test('falls back to the context of the account and leaves it out when unknown', () => {
    expect(launch(['--model=m2'], hubAccount('gemini', 40_000)).env).toMatchObject({
      ANTHROPIC_MODEL: 'm2',
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: '40000',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '10000',
    })
    const unknown = launch(['--model', 'm2'], hubAccount('openai'), { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '5' })
    expect('CLAUDE_CODE_MAX_CONTEXT_TOKENS' in unknown.env).toBe(false)
    expect(unknown.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS).toBe('32000')
  })

  test('keeps the permission rules and the tool list the user gave', () => {
    const mine = JSON.stringify({ permissions: { allow: ['Bash(ls)'], defaultMode: 'auto' } })
    const r = launch(['--settings', mine, '--tools=Read', '--model', 'm1'], hubAccount('openai'))
    expect(settingsOf(r.args).permissions).toEqual({ allow: ['Bash(ls)'], defaultMode: 'default', disableAutoMode: 'disable' })
    expect(r.args.slice(6)).toEqual(['--tools=Read', '--model', 'm1'])
  })

  test('the tool list goes before the end of the options', () => {
    expect(launch(['--model', 'm1', '--', 'hi'], hubAccount('openai')).args.slice(6)).toEqual(['--model', 'm1', '--tools', TOOLS, '--', 'hi'])
  })

  test('print and background runs get the same settings and permissions without the bridge', () => {
    for (const flag of ['-p', '--print', '--bg', '--background']) {
      const r = launch(['hi', flag, '--settings', '{"theme":"dark"}', '--model', 'm1'], hubAccount('openai'))
      expect(r.args[0]).toBe('--settings')
      expect(r.args.slice(2)).toEqual(['hi', flag, '--model', 'm1', '--tools', TOOLS])
      const settings = settingsOf(r.args)
      expect(settings.permissions).toEqual({ defaultMode: 'default', disableAutoMode: 'disable' })
      expect(settings).toMatchObject({ theme: 'dark', apiKeyHelper: '', env: { ANTHROPIC_MODEL: 'm1' } })
      expect(settings.hooks).toBeUndefined()
    }
  })

  test('cloud and teleport runs are refused because they cannot use the connection', () => {
    for (const flag of ['--cloud', '--teleport', '--teleport=abc']) {
      expect(() => launch([flag, '--model', 'm1'], hubAccount('openai'))).toThrow(
        `scherff: ${flag.replace('=abc', '')} runs in the cloud and cannot use this connection`,
      )
    }
  })

  test('a session or a print run without a model is refused', () => {
    for (const argv of [[], ['-n', 'x'], ['-p', 'hi'], ['--bg', 'hi'], ['--background'], ['--', '--model', 'm1']]) {
      expect(() => launch(argv, hubAccount('gemini'))).toThrow('Pick a model with --model')
    }
  })

  test('subcommands and version need no model and stay as typed', () => {
    for (const argv of [['--version'], ['mcp', 'list'], ['auth', 'status']]) {
      const r = launch(argv, hubAccount('openai'))
      expect(r.args).toEqual(argv)
      expect('ANTHROPIC_MODEL' in r.env).toBe(false)
    }
  })

  test('anthropic connections and ordinary accounts are launched as before', () => {
    for (const account of [hubAccount('anthropic', 9000), { id: 'a', dir: '/a', isDefault: false }]) {
      for (const argv of [[], ['--model', 'm1']]) {
        const r = launch(argv, account, { SCHERFF_MODEL_CONTEXT: '1', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BETAS: 'b' })
        expect(r.args.slice(6)).toEqual(argv)
        expect(settingsOf(r.args).permissions).toBeUndefined()
        expect(settingsOf(r.args).env).toBeUndefined()
        expect('apiKeyHelper' in settingsOf(r.args)).toBe(false)
        expect(r.env).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BETAS: 'b' })
        for (const other of [['-p', 'hi'], ['--bg'], ['--cloud'], ['--teleport']]) expect(launch(other, account).args).toEqual(other)
        expect('ANTHROPIC_MODEL' in r.env || 'API_TIMEOUT_MS' in r.env || 'SCHERFF_MODEL_CONTEXT' in r.env).toBe(false)
      }
    }
  })
})

describe('wrapper with a gemini or openai connection', () => {
  test('without --model exits 2 and does not start claude', () => {
    const root = wrapperRoot([], { accounts: [{ id: 'c1', api: { kind: 'openai', hub: { base: 'https://hub.test/c' } } }] })
    const r = runWrapper(root, ['-n', 'x'], { SCHERFF_ACCOUNT: 'c1' })
    expect(r.code).toBe(2)
    expect(r.out).toBe('')
    expect(r.err).toBe('scherff: Pick a model with --model\n')
    const ok = runWrapper(root, ['--model', 'm1'], { SCHERFF_ACCOUNT: 'c1', ARGV_OUT: join(root.home, 'argv') })
    expect(ok.code).toBe(0)
    expect(readFileSync(join(root.home, 'argv'), 'utf8')).toContain(`--tools\n${TOOLS}\n`)
  })
})
