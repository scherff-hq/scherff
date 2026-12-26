import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALARM_TITLE_MAX } from '@scherff/protocol'
import { agentUrlOf, hubHome, loadHubConfig } from '../../src/index'

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-'))
  dirs.push(dir)
  return dir
}

const write = (dir: string, config: unknown, mode = 0o600) => {
  const file = join(dir, 'hub.json')
  writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config), { mode })
  chmodSync(file, mode)
}

const load = (config: unknown) => {
  const dir = tempDir()
  write(dir, config)
  return loadHubConfig(dir)
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('loadHubConfig', () => {
  test('a missing hub.json gives the defaults', () => {
    const dir = tempDir()
    expect(loadHubConfig(dir)).toEqual({
      port: 7787,
      hostname: '127.0.0.1',
      path: '/agent',
      locale: 'en',
      database: { url: `sqlite:${join(dir, 'hub.db')}` },
      pluginSessionStartTimeoutSeconds: 300,
      machineGraceSeconds: 60,
      queue: { maxEntries: 10, previewChars: 80 },
      quota: { warnPercent: 80, criticalPercent: 95 },
      retention: { messagesDays: 60, filesDays: 60, transcriptsDays: 60, eventsDays: 7 },
      alarms: {
        enabled: true,
        sweepSeconds: 60,
        titleChars: 40,
        lateAfterSeconds: 60,
        minIntervalMinutes: 5,
        maxActive: 100,
        maxActivePerSession: 10,
        pauseAfterFailures: 5,
        awaitTimeoutSeconds: 600,
        reconnectTimeoutSeconds: 120,
        runsDays: 60,
      },
      jobs: { burstSeconds: 60, keepDays: 30, contactLostSeconds: 180, ticketDays: 7, silenceMinutes: 30, checkSeconds: 30 },
      adapters: [],
      plugins: [],
    })
  })

  test('reads every setting', () => {
    const full = {
      port: 0,
      hostname: '0.0.0.0',
      path: '/hub',
      publicOrigin: 'https://hub.example.test',
      locale: 'tr' as const,
      database: { url: 'postgres://u:p@db.example/hub' },
      syncTimeoutSeconds: 30,
      pluginSessionStartTimeoutSeconds: 90,
      machineGraceSeconds: 15,
      idle: { closeMinutes: 720, warnMinutes: 10 },
      queue: { maxEntries: 3, previewChars: 20 },
      quota: { warnPercent: 50, criticalPercent: 90 },
      retention: { messagesDays: 5, filesDays: 6, transcriptsDays: 7, eventsDays: 1 },
      alarms: {
        enabled: false,
        timezone: 'Europe/Istanbul',
        sweepSeconds: 30,
        titleChars: 20,
        lateAfterSeconds: 10,
        minIntervalMinutes: 1,
        maxActive: 50,
        maxActivePerSession: 5,
        pauseAfterFailures: 2,
        awaitTimeoutSeconds: 30,
        reconnectTimeoutSeconds: 20,
        runsDays: null,
      },
      jobs: { burstSeconds: 15, keepDays: 7, contactLostSeconds: 180, ticketDays: 7, silenceMinutes: 30, checkSeconds: 30 },
      adapters: [{ module: '@scherff/adapter-web', options: { port: 1 } }, { module: '/x/a.ts' }],
      plugins: [{ module: './plugins/a', options: { port: 2 } }, { module: 'some-package' }],
    }
    expect(load(full)).toEqual(full)
  })

  test('the agent url exists only with a public origin and follows its scheme and the configured path', () => {
    const config = load({ path: '/hub', hostname: '0.0.0.0' })
    expect(agentUrlOf(config)).toBeUndefined()
    expect(agentUrlOf({ ...config, publicOrigin: 'https://hub.example.test' })).toBe('wss://hub.example.test/hub')
    expect(agentUrlOf({ ...config, publicOrigin: 'https://localhost:8443' })).toBe('wss://localhost:8443/hub')
    expect(agentUrlOf({ ...config, publicOrigin: 'http://hub.example.test:8080' })).toBe('ws://hub.example.test:8080/hub')
  })

  test('a public origin must be an http or https url', () => {
    expect(() => load({ publicOrigin: 'ftp://hub.example.test' })).toThrow(/invalid hub config.*publicOrigin/)
    expect(() => load({ publicOrigin: 'hub' })).toThrow(/invalid hub config.*publicOrigin/)
  })

  test('a group-readable file is refused', () => {
    const dir = tempDir()
    write(dir, {}, 0o640)
    expect(() => loadHubConfig(dir)).toThrow(/accessible by other users.*chmod 600/)
  })

  test('invalid json and unknown values name the file', () => {
    const dir = tempDir()
    write(dir, '{nope')
    expect(() => loadHubConfig(dir)).toThrow(/invalid hub config/)
    expect(() => load({ port: 70000 })).toThrow(/invalid hub config.*port/)
    expect(() => load({ locale: 'de' })).toThrow(/invalid hub config.*locale/)
    expect(() => load({ path: 'agent' })).toThrow(/invalid hub config.*path/)
  })

  test('idle warn must be a positive integer below close, and both must be set', () => {
    expect(load({ idle: { closeMinutes: 720, warnMinutes: 10 } }).idle).toEqual({ closeMinutes: 720, warnMinutes: 10 })
    for (const bad of [
      { closeMinutes: 10, warnMinutes: 10 },
      { closeMinutes: 10, warnMinutes: 11 },
      { closeMinutes: 10, warnMinutes: 0 },
      { closeMinutes: 10, warnMinutes: 1.5 },
      { closeMinutes: 10 },
      { warnMinutes: 10 },
    ]) {
      expect(() => load({ idle: bad })).toThrow(/invalid hub config.*idle/)
    }
  })

  test('syncTimeoutSeconds is limited to the protocol maximum', () => {
    expect(load({ syncTimeoutSeconds: 60 }).syncTimeoutSeconds).toBe(60)
    expect(() => load({ syncTimeoutSeconds: 61 })).toThrow(/syncTimeoutSeconds must be at most 60/)
    expect(() => load({ syncTimeoutSeconds: 0 })).toThrow(/syncTimeoutSeconds/)
  })

  test('machineGraceSeconds defaults to 60, allows 0 and is bounded', () => {
    expect(load({}).machineGraceSeconds).toBe(60)
    expect(load({ machineGraceSeconds: 3600 }).machineGraceSeconds).toBe(3600)
    expect(() => load({ machineGraceSeconds: 3601 })).toThrow(/machineGraceSeconds must be at most 3600/)
    expect(load({ machineGraceSeconds: 0 }).machineGraceSeconds).toBe(0)
    expect(() => load({ machineGraceSeconds: -1 })).toThrow(/machineGraceSeconds/)
  })

  test('pluginSessionStartTimeoutSeconds defaults to 300 and is bounded', () => {
    expect(load({}).pluginSessionStartTimeoutSeconds).toBe(300)
    expect(load({ pluginSessionStartTimeoutSeconds: 3600 }).pluginSessionStartTimeoutSeconds).toBe(3600)
    expect(() => load({ pluginSessionStartTimeoutSeconds: 3601 })).toThrow(/pluginSessionStartTimeoutSeconds must be at most 3600/)
    expect(() => load({ pluginSessionStartTimeoutSeconds: 0 })).toThrow(/pluginSessionStartTimeoutSeconds/)
  })

  test('one consistent quota limit is accepted', () => {
    expect(load({ quota: { warnPercent: 50 } }).quota).toEqual({ warnPercent: 50, criticalPercent: 95 })
    expect(load({ quota: { criticalPercent: 90 } }).quota).toEqual({ warnPercent: 80, criticalPercent: 90 })
  })

  test('an inconsistent quota limit explains the defaults', () => {
    expect(() => load({ quota: { warnPercent: 96 } })).toThrow(/default.*80.*95/)
    expect(() => load({ quota: { criticalPercent: 70 } })).toThrow(/quota\.warnPercent \(80\)/)
  })

  test('queue limits must be positive integers', () => {
    expect(load({ queue: { maxEntries: 4 } }).queue).toEqual({ maxEntries: 4, previewChars: 80 })
    expect(() => load({ queue: { maxEntries: 0 } })).toThrow(/queue/)
  })

  test('only postgres, sqlite, file and memory database urls are accepted', () => {
    for (const url of ['postgres://h/db', 'postgresql://h/db', 'sqlite:/x/a.db', 'sqlite:///x/a.db', 'file:/x/a.db', ':memory:']) {
      expect(load({ database: { url } }).database.url).toBe(url)
    }
    for (const url of ['mysql://h/db', 'http://h', '/x/a.db', '', 'memory']) {
      expect(() => load({ database: { url } })).toThrow(/invalid hub config.*database\.url/)
    }
  })

  test('retention: absent block or omitted field takes the default, null keeps forever', () => {
    expect(load({}).retention).toEqual({ messagesDays: 60, filesDays: 60, transcriptsDays: 60, eventsDays: 7 })
    expect(load({ retention: {} }).retention).toEqual({ messagesDays: 60, filesDays: 60, transcriptsDays: 60, eventsDays: 7 })
    expect(load({ retention: { messagesDays: 30 } }).retention).toEqual({
      messagesDays: 30,
      filesDays: 60,
      transcriptsDays: 60,
      eventsDays: 7,
    })
    expect(load({ retention: { filesDays: null, eventsDays: null } }).retention).toEqual({
      messagesDays: 60,
      filesDays: null,
      transcriptsDays: 60,
      eventsDays: null,
    })
    expect(() => load({ retention: { messagesDays: 0 } })).toThrow(/retention/)
    expect(() => load({ retention: { messagesDays: -1 } })).toThrow(/retention/)
  })

  test('an adapter needs a module', () => {
    expect(() => load({ adapters: [{ options: {} }] })).toThrow(/adapters/)
  })

  test('a plugin needs a module', () => {
    expect(() => load({ plugins: [{ options: {} }] })).toThrow(/plugins/)
  })
})

describe('hubHome', () => {
  test('uses SCHERFF_HUB_DIR when set and ~/.scherff-hub otherwise', () => {
    expect(hubHome({ SCHERFF_HUB_DIR: '/tmp/sh-x' })).toBe('/tmp/sh-x')
    expect(hubHome({})).toBe(join(homedir(), '.scherff-hub'))
    expect(hubHome({ SCHERFF_HUB_DIR: '' })).toBe(join(homedir(), '.scherff-hub'))
  })

  test('with SCHERFF_HUB_DIR set the default home is never read', () => {
    const fakeHome = tempDir()
    mkdirSync(join(fakeHome, '.scherff-hub'))
    write(join(fakeHome, '.scherff-hub'), { port: 1111 })
    const target = tempDir()
    const saved = { HOME: process.env.HOME, SCHERFF_HUB_DIR: process.env.SCHERFF_HUB_DIR }
    process.env.HOME = fakeHome
    process.env.SCHERFF_HUB_DIR = target
    try {
      expect(hubHome(process.env)).toBe(target)
      expect(loadHubConfig(hubHome(process.env)).port).toBe(7787)
      write(target, { port: 2222 })
      expect(loadHubConfig(hubHome(process.env)).port).toBe(2222)
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
      }
    }
  })
})

describe('alarms config', () => {
  test('alarms defaults', () => {
    const alarms = load({}).alarms
    expect(alarms.timezone).toBeUndefined()
    expect(alarms).toEqual({
      enabled: true,
      sweepSeconds: 60,
      titleChars: 40,
      lateAfterSeconds: 60,
      minIntervalMinutes: 5,
      maxActive: 100,
      maxActivePerSession: 10,
      pauseAfterFailures: 5,
      awaitTimeoutSeconds: 600,
      reconnectTimeoutSeconds: 120,
      runsDays: 60,
    })
  })

  test('alarms.titleChars cannot exceed the alarm title limit', () => {
    expect(load({ alarms: { titleChars: ALARM_TITLE_MAX } }).alarms.titleChars).toBe(ALARM_TITLE_MAX)
    expect(() => load({ alarms: { titleChars: ALARM_TITLE_MAX + 1 } })).toThrow(/titleChars/)
  })

  test('unknown alarms.timezone fails loading with the message', () => {
    expect(() => load({ alarms: { timezone: 'Mars/Base' } })).toThrow(/alarms.timezone must be an IANA time zone name/)
  })

  test('maxActivePerSession above maxActive fails', () => {
    expect(() => load({ alarms: { maxActive: 5, maxActivePerSession: 6 } })).toThrow(/maxActivePerSession/)
  })

  test('Europe/Istanbul is accepted', () => {
    expect(load({ alarms: { timezone: 'Europe/Istanbul' } }).alarms.timezone).toBe('Europe/Istanbul')
  })
})

describe('jobs config', () => {
  test('jobs defaults and overrides', () => {
    expect(load({}).jobs).toEqual({ burstSeconds: 60, keepDays: 30, contactLostSeconds: 180, ticketDays: 7, silenceMinutes: 30, checkSeconds: 30 })
    expect(load({ jobs: { burstSeconds: 10 } }).jobs).toEqual({
      burstSeconds: 10,
      keepDays: 30,
      contactLostSeconds: 180,
      ticketDays: 7,
      silenceMinutes: 30,
      checkSeconds: 30,
    })
  })

  test('jobs values must be positive whole numbers', () => {
    expect(() => load({ jobs: { burstSeconds: 0 } })).toThrow(/jobs/)
    expect(() => load({ jobs: { keepDays: 1.5 } })).toThrow(/jobs/)
  })
})
