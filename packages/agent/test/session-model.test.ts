import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AccountApi, ConnectionModel, SessionInfo } from '@scherff/protocol'
import type { Account, AgentCoreDeps } from '../src/index'
import { sessionModel } from '../src/connections/session-model'
import { command, dataOf, done, errorOf, ofType, session, setup, tick, type CoreSetup } from './support/core'
import { SID, fakeGit, type FakeRepo, type GitCall } from './support/git'
import { old, rollover, waitPolls, writeNote } from './support/rollover'
import { cleanupDirs, shortDir } from './support/sessions'

afterEach(cleanupDirs)

const BIG = { id: 'big', label: 'Big', context: 196_608, output: 8192 }
const SMALL = { id: 'small', label: 'Small' }
const BOTH = [BIG, SMALL]

const HUB = { base: 'https://hub.example/agent/model' }

const ACCOUNTS: Account[] = [
  { id: 'default', isDefault: true },
  { id: 'h2', isDefault: false, dir: '/acc/h2' },
  { id: 'gem', isDefault: false, dir: '/acc/gem', api: { kind: 'gemini', hub: HUB } },
  { id: 'ant', isDefault: false, dir: '/acc/ant', api: { kind: 'anthropic', hub: HUB } },
]

interface Link {
  connections: NonNullable<AgentCoreDeps['connections']>
  refreshed: () => number
}

function link(models: ConnectionModel[], later?: ConnectionModel[]): Link {
  let current = models
  let count = 0
  return {
    connections: {
      apiOf: (id: string): AccountApi => ({ kind: id === 'gem' ? 'gemini' : 'anthropic', models: current, hub: true }),
      sweep: () => undefined,
      refreshModels: () => {
        count += 1
        current = later ?? current
        return Promise.resolve()
      },
    },
    refreshed: () => count,
  }
}

const assistant = (model: string, extra: object = {}) =>
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', model, usage: { input_tokens: 1 } }, ...extra })

function transcript(...lines: string[]): string {
  const path = join(shortDir(), 'transcript.jsonl')
  writeFileSync(path, lines.join('\n') + '\n')
  return path
}

function core(models: ConnectionModel[], last: string | undefined, over: Partial<SessionInfo> = {}, later?: ConnectionModel[]) {
  const connected = link(models, later)
  const path = last === undefined ? undefined : transcript(assistant(last), assistant('<synthetic>'), assistant('side', { isSidechain: true }))
  const s = setup({ connections: connected.connections, transcriptPath: () => path }, (f) => {
    f.accounts = ACCOUNTS
    f.sessions = [session(over)]
  })
  return { s, refreshed: connected.refreshed }
}

const REQUIRED = { code: 'connection_model_required' as const }

describe('sessionModel', () => {
  const gemini = (models: ConnectionModel[]): AccountApi => ({ kind: 'gemini', hub: true, models })

  test('gives nothing for ordinary and anthropic accounts', () => {
    expect(sessionModel(undefined, 'big')).toBeUndefined()
    expect(sessionModel({ kind: '', models: [] }, 'big')).toBeUndefined()
    expect(sessionModel({ kind: 'anthropic', models: BOTH }, 'big')).toBeUndefined()
  })

  test('takes the wanted model when offered, else the only one, else refuses', () => {
    expect(sessionModel(gemini(BOTH), 'big')).toEqual({ id: 'big', context: 196_608, output: 8192 })
    expect(sessionModel(gemini(BOTH), 'small')).toEqual({ id: 'small' })
    expect(sessionModel({ kind: 'openai', models: [SMALL] }, 'gone')).toEqual({ id: 'small' })
    expect(sessionModel(gemini([SMALL]), undefined)).toEqual({ id: 'small' })
    for (const [models, wanted] of [
      [BOTH, 'gone'],
      [BOTH, undefined],
      [[], 'big'],
    ] as const) {
      expect(() => sessionModel(gemini([...models]), wanted)).toThrow('connection_model_required')
    }
  })
})

describe('the reason of a refusal', () => {
  test('is the error of a model list that could not be read', () => {
    const api = (models: ConnectionModel[]): AccountApi => ({ kind: 'openai', models, error: 'connection_key_rejected' })
    expect(() => sessionModel(api([]), 'big')).toThrow('connection_key_rejected')
    expect(() => sessionModel(api(BOTH), 'gone')).toThrow('connection_model_required')
  })
})

describe('launch', () => {
  const launch = (s: CoreSetup, accountId: string, model?: string) =>
    command(s, 'launch', { provider: 'claude', cwd: '/x/demo', accountId, ...(model === undefined ? {} : { model }) })

  test('passes an offered model, falls back to the only one and refuses otherwise', async () => {
    const both = core(BOTH, undefined)
    done(await launch(both.s, 'gem', 'small'))
    expect(errorOf(await launch(both.s, 'gem', 'gone'))).toEqual(REQUIRED)
    expect(errorOf(await launch(both.s, 'gem'))).toEqual(REQUIRED)
    expect(both.s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', undefined, 'gem', 'small']])
    const one = core([SMALL], undefined)
    done(await launch(one.s, 'gem'))
    expect(one.s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', undefined, 'gem', 'small']])
  })

  test('an anthropic connection gets the chosen model as it is', async () => {
    const { s, refreshed } = core([], undefined)
    done(await launch(s, 'ant', 'claude-x'))
    expect(s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', undefined, 'ant', 'claude-x']])
    expect(refreshed()).toBe(0)
  })

  test('an empty list is refreshed once before refusing', async () => {
    const found = core([], undefined, {}, BOTH)
    done(await launch(found.s, 'gem', 'big'))
    expect(found.refreshed()).toBe(1)
    const none = core([], undefined)
    expect(errorOf(await launch(none.s, 'gem', 'big'))).toEqual(REQUIRED)
    expect(none.refreshed()).toBe(1)
    expect(none.s.fakes.called('startNew')).toEqual([])
  })
})

describe('resume', () => {
  const resume = (s: CoreSetup, accountId: string) => command(s, 'resume', { provider: 'claude', cwd: '/x/demo', sessionId: 'sid-old', accountId })

  test('takes the last real model of the transcript, the only one, or refuses', async () => {
    const offered = core(BOTH, 'big')
    done(await resume(offered.s, 'gem'))
    expect(offered.s.fakes.called('resume')).toEqual([['resume', '/x/demo', 'sid-old', 'gem', undefined, 'big']])
    const one = core([SMALL], 'claude-x')
    done(await resume(one.s, 'gem'))
    expect(one.s.fakes.called('resume')).toEqual([['resume', '/x/demo', 'sid-old', 'gem', undefined, 'small']])
    const missing = core(BOTH, 'claude-x')
    expect(errorOf(await resume(missing.s, 'gem'))).toEqual(REQUIRED)
    expect(missing.s.fakes.called('resume')).toEqual([])
  })

  test('ordinary and anthropic accounts get no model', async () => {
    const { s } = core(BOTH, 'big')
    done(await resume(s, 'h2'))
    done(await resume(s, 'ant'))
    expect(s.fakes.called('resume')).toEqual([
      ['resume', '/x/demo', 'sid-old', 'h2'],
      ['resume', '/x/demo', 'sid-old', 'ant'],
    ])
  })
})

describe('account switch', () => {
  const to = (s: CoreSetup, accountId: string) => command(s, 'switchAccount', { sessionId: 'sid-1', accountId })

  async function switched(s: CoreSetup, accountId: string) {
    const r = to(s, accountId)
    for (let i = 0; i < 10 && s.fakes.called('stop').length === 0; i++) await tick()
    s.fakes.sessions = [session({ connected: false, status: 'ended' })]
    s.core.onBridgeChange(s.fakes.sessions[0] ?? session())
    done(await r)
    return s.fakes.called('resume')
  }

  test('resumes with an offered or the only model', async () => {
    expect(await switched(core(BOTH, 'big').s, 'gem')).toEqual([['resume', '/x/demo', 'sid-1', 'gem', undefined, 'big']])
    expect(await switched(core([SMALL], 'claude-x').s, 'gem')).toEqual([['resume', '/x/demo', 'sid-1', 'gem', undefined, 'small']])
    expect(await switched(core(BOTH, 'big').s, 'h2')).toEqual([['resume', '/x/demo', 'sid-1', 'h2']])
  })

  test('the session is read again after the model list is asked for', async () => {
    const connected = link([], BOTH)
    const path = transcript(assistant('big'))
    const s: CoreSetup = setup(
      {
        connections: {
          ...connected.connections,
          refreshModels: async () => {
            await connected.connections.refreshModels?.()
            s.fakes.sessions = [session({ status: 'busy' })]
          },
        },
        transcriptPath: () => path,
      },
      (f) => {
        f.accounts = ACCOUNTS
      },
    )
    expect(dataOf(await to(s, 'gem'))).toEqual({ outcome: 'busy' })
    expect([...s.fakes.called('stop'), ...s.fakes.called('resume')]).toEqual([])
  })

  test('a refusal leaves the running session alone', async () => {
    const { s } = core(BOTH, 'claude-x')
    expect(errorOf(await to(s, 'gem'))).toEqual(REQUIRED)
    expect([...s.fakes.called('stop'), ...s.fakes.called('resume'), ...s.fakes.called('setAccount')]).toEqual([])
    expect(s.clock.timers.size).toBe(0)
  })
})

describe('folder handoff', () => {
  function receiver(models: ConnectionModel[]) {
    const git: GitCall[] = []
    const path = shortDir()
    mkdirSync(join(path, '.git'))
    const repo: FakeRepo = { repo: true, status: '', head: 'old0000', branch: 'main', remote: 'https://github.com/e/demo' }
    const configDir = shortDir()
    const s = setup({ connections: link(models).connections, handoff: { git: fakeGit({ [path]: repo }, git), configDir: () => configDir } }, (f) => {
      f.accounts = ACCOUNTS
      f.favorites = [{ label: 'srv', path, repo: 'https://github.com/e/demo' }]
      f.sessions = []
    })
    const receive = async (last: string) => {
      const base = { sessionId: SID, targetPath: path, git: {} }
      done(await command(s, 'handoffReceive', { ...base, transferId: 't1', lines: [assistant(last), assistant('<synthetic>')] }))
      return command(s, 'handoffReceive', { ...base, transferId: 't1', accountId: 'gem' })
    }
    return { s, path, receive, git, configDir }
  }

  test('resumes with an offered or the only model of the received transcript', async () => {
    const offered = receiver(BOTH)
    done(await offered.receive('big'))
    expect(offered.s.fakes.called('resume')).toEqual([['resume', offered.path, SID, 'gem', undefined, 'big']])
    const one = receiver([SMALL])
    done(await one.receive('claude-x'))
    expect(one.s.fakes.called('resume')).toEqual([['resume', one.path, SID, 'gem', undefined, 'small']])
  })

  test('refuses a missing model before starting anything', async () => {
    const r = receiver(BOTH)
    expect(errorOf(await r.receive('claude-x'))).toEqual(REQUIRED)
    expect(r.s.fakes.called('resume')).toEqual([])
    expect(r.s.fakes.called('setAccount')).toEqual([])
    expect(r.git.map((c) => c.args[0])).not.toContain('checkout')
    expect(readdirSync(r.configDir)).toEqual([])
  })
})

describe('rollover', () => {
  function rolling(models: ConnectionModel[], last: string | undefined, known?: string) {
    const path = last === undefined ? transcript(JSON.stringify({ type: 'user' })) : transcript(assistant(last))
    const over = { account: 'gem', transcriptPath: path, ...(known === undefined ? {} : { model: known }) }
    return rollover({ connections: link(models).connections, accounts: () => ACCOUNTS }, [old(over)])
  }

  async function handed(s: ReturnType<typeof rolling>) {
    const p = s.core.onHandoff('old', writeNote(s.home, 'note'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2', contextUsed: undefined })]
    await waitPolls(s, 1)
    return p
  }

  test('starts the next session with an offered or the only model', async () => {
    for (const [models, last, expected] of [
      [BOTH, 'big', 'big'],
      [[SMALL], 'claude-x', 'small'],
    ] as const) {
      const s = rolling([...models], last)
      expect(await handed(s)).toEqual({ ok: true, title: 'demo 2' })
      expect(s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', 'demo 2', 'gem', expected]])
    }
  })

  test('takes the model the session is known by when the transcript has none', async () => {
    const s = rolling(BOTH, undefined, 'big')
    expect(await handed(s)).toEqual({ ok: true, title: 'demo 2' })
    expect(s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', 'demo 2', 'gem', 'big']])
  })

  test('a refusal leaves the running session alone', async () => {
    const s = rolling(BOTH, 'claude-x')
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'claude', accountId: 'gem', keep: false }))
    expect(await s.core.onHandoff('old', writeNote(s.home, 'note'))).toEqual({ ok: false, error: 'connection_model_required' })
    expect([...s.fakes.called('startNew'), ...s.fakes.called('stop'), ...s.fakes.called('close')]).toEqual([])
    await tick()
    expect(ofType(s.received, 'rolloverFailed')[0]).toMatchObject({ tag: 'old', error: REQUIRED })
  })
})
