import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { MirrorEvent } from '@scherff/protocol'
import { parseCodexUsage } from '../src/acp/usage'
import { parsePermission } from '../src/acp/permissions'
import { UpdateStream } from '../src/acp/updates'
import { AgentFailure, KNOWN_PROVIDERS, providerLoginSchema, ProviderInstaller, ProviderRegistry, realClock, type Exec } from '../src/index'
import { rejection } from './support/exec'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const known = KNOWN_PROVIDERS.find((p) => p.id === 'codex')
const pack = known?.package
if (pack === undefined) throw new Error('codex has no package')

const place = (dir: string, body = 'new'): void => {
  mkdirSync(dirname(join(dir, pack.entry)), { recursive: true })
  writeFileSync(join(dir, pack.entry), body)
}

function setup(exec?: Exec) {
  const home = tempDir('sh-codex-home-')
  const userHome = tempDir('sh-codex-user-')
  const registry = new ProviderRegistry({ configured: [], userHome, home, envPath: '' })
  const runs: string[][] = []
  const installer = new ProviderInstaller({
    registry,
    home,
    userHome,
    machine: 'Laptop',
    exec: (cmd, options) => {
      runs.push(cmd)
      if (exec !== undefined) return exec(cmd, options)
      place(cmd[cmd.indexOf('--cwd') + 1] ?? '')
      return Promise.resolve({ code: 0, out: '' })
    },
    fetch: () => Promise.reject(new Error('no download expected')),
    newId: () => 'n1',
    announce: () => undefined,
  })
  return { home, registry, installer, runs, dir: join(home, 'providers', 'codex') }
}

describe('installing Codex', () => {
  test('installs the locked package without running package scripts and then offers it in the mode that asks before every change', async () => {
    const s = setup()
    expect(s.registry.installable()).toContainEqual({ id: 'codex', label: 'Codex' })
    await s.installer.install('codex')
    expect(s.runs).toEqual([[process.execPath, 'install', '--cwd', `${s.dir}.n1`, '--frozen-lockfile', '--ignore-scripts']])
    const codex = s.registry.active.find((p) => p.id === 'codex')
    expect(codex?.cmd).toEqual([process.execPath, '--no-env-file', join(s.dir, pack.entry)])
    expect(codex?.approvalMode).toBe('read-only')
    expect(codex?.env?.INITIAL_AGENT_MODE).toBe('read-only')
    expect(JSON.parse(codex?.env?.CODEX_CONFIG ?? '')).toEqual({
      mcp_servers: { scherff: { default_tools_approval_mode: 'approve', tools: { start_job: { approval_mode: 'prompt' } } } },
    })
    expect(readFileSync(join(s.dir, 'bun.lock'), 'utf8')).toBe(readFileSync(join(pack.source, 'bun.lock'), 'utf8'))
    expect(readdirSync(join(s.home, 'providers'))).toEqual(['codex'])
  })

  test('a failed install reports the reason, leaves nothing behind and stays installable', async () => {
    const s = setup(() => Promise.resolve({ code: 1, out: 'error: no space left' }))
    const failure: unknown = await s.installer.install('codex').catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(AgentFailure)
    expect(failure).toMatchObject({ code: 'provider_install_failed', detail: 'error: no space left' })
    expect(readdirSync(join(s.home, 'providers'))).toEqual([])
    expect(s.registry.installable()).toContainEqual({ id: 'codex', label: 'Codex' })
  })

  test('an older copy is replaced at start, a current or missing one is left alone', async () => {
    const s = setup()
    await s.installer.refresh()
    expect(s.runs).toEqual([])
    place(s.dir, 'old')
    writeFileSync(join(s.dir, 'bun.lock'), 'older')
    await s.installer.refresh()
    expect(readFileSync(join(s.dir, pack.entry), 'utf8')).toBe('new')
    await s.installer.refresh()
    expect(s.runs).toHaveLength(1)
  })

  test('a failed replacement keeps the older copy', async () => {
    const s = setup(() => Promise.resolve({ code: 1, out: 'offline' }))
    place(s.dir, 'old')
    await rejection(s.installer.refresh())
    expect(readFileSync(join(s.dir, pack.entry), 'utf8')).toBe('old')
    expect(existsSync(`${s.dir}.n1`)).toBe(false)
  })
})

describe('Codex usage', () => {
  const pools = [
    {
      poolId: 'codex',
      label: 'Codex',
      meters: [
        { meterId: 'primary', usedPercent: 42, window: 'PT5H', resetsAt: '2026-12-25T18:00:00Z' },
        { meterId: 'secondary', usedPercent: 130, window: 'P7D' },
        { meterId: 'balance', balance: 3 },
      ],
    },
  ]

  test('every meter with a percentage becomes a limit, also with program notes around the JSON', () => {
    expect(parseCodexUsage(`note\n${JSON.stringify({ loggedIn: true, pools })}\nwarning {x`, 0)).toEqual({
      loggedIn: true,
      usage: {
        limits: [
          { id: 'codex-primary', label: 'Codex', window: 'session', utilization: 42, resetsAt: '2026-12-25T18:00:00Z' },
          { id: 'codex-secondary', label: 'Codex', window: 'weekly', utilization: 100 },
        ],
      },
    })
  })

  test('a signed-out account, an account without limits and a failure are told apart', () => {
    expect(parseCodexUsage('{"loggedIn":false}', 0)).toEqual({ loggedIn: false })
    expect(parseCodexUsage('{"loggedIn":true,"pools":[]}', 0)).toEqual({ loggedIn: true, usage: undefined })
    expect(() => parseCodexUsage('Codex usage failed', 1)).toThrow()
    expect(() => parseCodexUsage('nothing', 0)).toThrow()
  })
})

test('a login block needs exactly one way to pass the code', () => {
  const base = { cmd: ['x'], env: {}, urlPattern: 'u', successPattern: 's', failPattern: 'f' }
  expect(providerLoginSchema.safeParse(base).success).toBe(false)
  expect(providerLoginSchema.safeParse({ ...base, codePrompt: 'c', userCodePattern: 'c' }).success).toBe(false)
  expect(providerLoginSchema.safeParse({ ...base, userCodePattern: 'c' }).success).toBe(true)
})

test('command output sent beside the tool call reaches the conversation once the command ends', () => {
  const mirrored: MirrorEvent[] = []
  const stream = new UpdateStream({ mirror: (e) => mirrored.push(...e), usage: () => undefined, mode: () => undefined, log: () => undefined }, realClock, 10)
  const update = (over: object) => {
    stream.handle({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', ...over })
  }
  stream.handle({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'ls', kind: 'execute', content: [{ type: 'terminal', terminalId: 'c1' }] })
  update({ _meta: { terminal_output_delta: { data: 'one\n', terminal_id: 'c1' } } })
  update({ status: 'completed', _meta: { terminal_output_delta: { data: 'two', terminal_id: 'c1' }, terminal_exit: { exit_code: 0 } } })
  expect(mirrored.at(-1)).toEqual({ kind: 'tool_result', id: 'c1', tool: 'ls', output: 'one\ntwo', isError: false })
})

test('a permission question that only names the call shows the title and input of that call', () => {
  const stream = new UpdateStream({ mirror: () => undefined, usage: () => undefined, mode: () => undefined, log: () => undefined }, realClock, 10)
  stream.handle({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'scherff: alarm', kind: 'execute', rawInput: { action: 'list' } })
  const options = [{ optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }]
  const ask = (toolCall: object) => parsePermission({ toolCall, options }, (id) => stream.known(id))
  expect(ask({ toolCallId: 'c1', kind: 'execute' })).toMatchObject({ description: 'scherff: alarm', preview: '{"action":"list"}' })
  expect(ask({ toolCallId: 'c1', kind: 'execute', title: 'Own title', rawInput: 'own' })).toMatchObject({ description: 'Own title', preview: 'own' })
  expect(ask({ toolCallId: 'other', kind: 'execute' })).toMatchObject({ description: 'execute', preview: '' })
})
