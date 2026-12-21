import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAgentConfig, scherffHome, secureHubUrl } from '../src/index'

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-cfg-'))
  dirs.push(dir)
  return dir
}

const base = { hubUrl: 'wss://hub.example/agent', machineId: 'mac', token: 't', name: 'Laptop' }

const write = (dir: string, config: unknown, mode = 0o600) => {
  const file = join(dir, 'agent.json')
  writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config), { mode })
  chmodSync(file, mode)
  return file
}

const JOBS = {
  pollSeconds: 5,
  reportSeconds: 15,
  silenceMinutes: 30,
  readChunkBytes: 65_536,
  readBudgetBytes: 8_388_608,
  keepHours: 72,
  maxLineChars: 2048,
  scanBudgetMs: 1000,
  scanGraceMs: 500,
  maxRunning: 50,
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('loadAgentConfig', () => {
  test('the price list can be turned off with a null url', () => {
    const dir = tempDir()
    write(dir, { ...base, prices: { url: null } })
    expect(loadAgentConfig(dir).prices).toEqual({ url: null, refreshHours: 24 })
    write(dir, { ...base, prices: { url: 'http://x.example/p.json' } })
    expect(() => loadAgentConfig(dir)).toThrow(/https/)
  })

  test('reads agent.json and fills the defaults', () => {
    const dir = tempDir()
    write(dir, base)
    expect(loadAgentConfig(dir)).toEqual({
      ...base,
      favorites: [],
      accounts: [],
      plugins: [],
      tmuxPrefix: 'scherff-',
      alarmReplyTimeoutSeconds: 30,
      providers: [],
      jobs: JOBS,
      prices: { url: 'https://models.dev/api.json', refreshHours: 24 },
      acp: { flushMs: 1500, killMs: 5000, drainMs: 250, maxLineLength: 8_388_608, openDeadlineMs: 45_000, keepDays: 60 },
    })
  })

  test('reads every optional setting', () => {
    const dir = tempDir()
    const full = {
      ...base,
      favorites: [{ label: 'app', path: '/x/app' }],
      reposDir: '/r/repos',
      keepAwake: true,
      subagents: { maxListed: 3 },
      rollover: { thresholdTokens: 1000, helloTimeoutMs: 5000 },
      sessionPath: '/opt/bin:/usr/bin',
      contextLimit: 200000,
      trustedDirs: ['/u/work'],
      accounts: [{ id: 'work', email: 'w@example.test' }],
      locale: 'tr' as const,
      tmuxPrefix: 'x-',
      alarmReplyTimeoutSeconds: 12,
    }
    write(dir, full)
    expect(loadAgentConfig(dir)).toEqual({
      ...full,
      plugins: [],
      subagents: { maxListed: 3, tailBytes: 65_536 },
      providers: [],
      jobs: JOBS,
      prices: { url: 'https://models.dev/api.json', refreshHours: 24 },
      acp: { flushMs: 1500, killMs: 5000, drainMs: 250, maxLineLength: 8_388_608, openDeadlineMs: 45_000, keepDays: 60 },
    })
  })

  test('job settings can be overridden one by one', () => {
    const dir = tempDir()
    write(dir, { ...base, jobs: { silenceMinutes: 10, pollSeconds: 2 } })
    expect(loadAgentConfig(dir).jobs).toEqual({ ...JOBS, silenceMinutes: 10, pollSeconds: 2 })
  })

  test('a job setting that is not a positive integer is refused', () => {
    const dir = tempDir()
    write(dir, { ...base, jobs: { silenceMinutes: 0 } })
    expect(() => loadAgentConfig(dir)).toThrow(/jobs/)
  })

  test('a leftover rollover.quotaLimit is ignored', () => {
    const dir = tempDir()
    write(dir, { ...base, rollover: { thresholdTokens: 200000, quotaLimit: 90, helloTimeoutMs: 90000 } })
    expect(loadAgentConfig(dir).rollover).toEqual({ thresholdTokens: 200000, helloTimeoutMs: 90000 })
  })

  test('rollover.subagentThresholdTokens is read', () => {
    const dir = tempDir()
    write(dir, { ...base, rollover: { thresholdTokens: 200000, subagentThresholdTokens: 300000, helloTimeoutMs: 90000 } })
    expect(loadAgentConfig(dir).rollover).toEqual({ thresholdTokens: 200000, subagentThresholdTokens: 300000, helloTimeoutMs: 90000 })
  })

  test('missing, unparsable or invalid configs fail with the file path', () => {
    const dir = tempDir()
    expect(() => loadAgentConfig(dir)).toThrow(`agent config missing: ${join(dir, 'agent.json')}`)
    write(dir, '{bad')
    expect(() => loadAgentConfig(dir)).toThrow(`invalid agent config ${join(dir, 'agent.json')}`)
    write(dir, { hubUrl: 'https://hub/agent', machineId: '', token: 't', name: 'n', favorites: [{ label: 'x' }] })
    expect(() => loadAgentConfig(dir)).toThrow(/hubUrl.*machineId.*favorites\.0\.path/)
  })

  test('plain ws:// is accepted only for a loopback hub, anything remote needs wss://', () => {
    const dir = tempDir()
    for (const ok of ['ws://127.0.0.1:8787/agent', 'ws://localhost:8787/agent', 'ws://[::1]:8787/agent', 'wss://hub.example/agent']) {
      write(dir, { ...base, hubUrl: ok })
      expect(loadAgentConfig(dir).hubUrl).toBe(ok)
      expect(secureHubUrl(ok)).toBe(true)
    }
    for (const bad of ['ws://hub.example/agent', 'ws://10.0.0.5:8787/agent', 'ws://127.0.0.1.evil.example/agent', 'http://127.0.0.1/agent']) {
      write(dir, { ...base, hubUrl: bad })
      expect(() => loadAgentConfig(dir)).toThrow(/hubUrl must be wss:\/\//)
    }
  })

  test('an agent.json readable by others is refused without echoing the token', () => {
    const dir = tempDir()
    const file = write(dir, { ...base, token: 'TOPSECRET' }, 0o644)
    let message = ''
    try {
      loadAgentConfig(dir)
    } catch (e) {
      message = e instanceof Error ? e.message : ''
    }
    expect(message).toBe(`agent config ${file} is accessible by other users (mode 644); run chmod 600 ${file}`)
    expect(message).not.toContain('TOPSECRET')
    chmodSync(file, 0o640)
    expect(() => loadAgentConfig(dir)).toThrow('mode 640')
  })

  test('reposDir and trustedDirs must be absolute', () => {
    const dir = tempDir()
    write(dir, { ...base, reposDir: '/r/repos', trustedDirs: ['/u/a', '/u/b'] })
    expect(loadAgentConfig(dir)).toMatchObject({ reposDir: '/r/repos', trustedDirs: ['/u/a', '/u/b'] })
    write(dir, { ...base, reposDir: 'repos' })
    expect(() => loadAgentConfig(dir)).toThrow(/reposDir/)
    write(dir, { ...base, trustedDirs: ['Herd'] })
    expect(() => loadAgentConfig(dir)).toThrow(/absolute/)
    write(dir, base)
    expect(loadAgentConfig(dir).trustedDirs).toBeUndefined()
  })

  test('syncTimeoutSeconds is not part of the agent config and is ignored when present', () => {
    const dir = tempDir()
    write(dir, { ...base, syncTimeoutSeconds: 61 })
    expect(loadAgentConfig(dir)).not.toHaveProperty('syncTimeoutSeconds')
  })

  test('rejects an unknown locale and an empty tmux prefix', () => {
    const dir = tempDir()
    write(dir, { ...base, locale: 'xx' })
    expect(() => loadAgentConfig(dir)).toThrow(/locale/)
    write(dir, { ...base, tmuxPrefix: '' })
    expect(() => loadAgentConfig(dir)).toThrow(/tmuxPrefix/)
  })
})

describe('scherffHome', () => {
  test('uses SCHERFF_DIR when set and ~/.scherff otherwise', () => {
    expect(scherffHome({ SCHERFF_DIR: '/tmp/sh-x' })).toBe('/tmp/sh-x')
    expect(scherffHome({})).toBe(join(homedir(), '.scherff'))
    expect(scherffHome({ SCHERFF_DIR: '' })).toBe(join(homedir(), '.scherff'))
  })

  test('with SCHERFF_DIR set the default home is never read', () => {
    const fakeHome = tempDir()
    mkdirSync(join(fakeHome, '.scherff'))
    write(join(fakeHome, '.scherff'), base)
    const target = tempDir()
    const saved = { HOME: process.env.HOME, SCHERFF_DIR: process.env.SCHERFF_DIR }
    process.env.HOME = fakeHome
    process.env.SCHERFF_DIR = target
    try {
      expect(scherffHome(process.env)).toBe(target)
      expect(() => loadAgentConfig(scherffHome(process.env))).toThrow(`agent config missing: ${join(target, 'agent.json')}`)
      write(target, { ...base, name: 'Target' })
      expect(loadAgentConfig(scherffHome(process.env)).name).toBe('Target')
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
      }
    }
  })
})
