import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { encodeCwd } from '../src/index'
import { command, dataOf, done, errorOf, session, setup, type CoreSetup } from './support/core'
import { SID, fakeGit, type FakeRepo, type GitCall } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterEach(cleanupDirs)

const HEAD = 'abc1234def5678900000000000000000000000ff'
const WIP = 'wip0000000000000000000000000000000000001'
const REMOTE = 'https://github.com/e/demo'
const SOURCE = '/work/demo'

const userLine = (text: string, cwd = SOURCE) => JSON.stringify({ type: 'user', cwd, sessionId: SID, message: { role: 'user', content: text } })

interface Receiver {
  s: CoreSetup
  path: string
  configDir: string
  repo: FakeRepo
  calls: GitCall[]
}

function receiver(accountDir = shortDir()): Receiver {
  const path = shortDir()
  mkdirSync(join(path, '.git'))
  const repo: FakeRepo = {
    repo: true,
    status: '',
    head: 'old0000',
    branch: 'main',
    remote: REMOTE,
    localBranches: { main: 'old0000' },
    originBranches: { main: HEAD },
    known: [HEAD, WIP],
  }
  const calls: GitCall[] = []
  const s = setup({ handoff: { git: fakeGit({ [path]: repo }, calls), configDir: () => accountDir } }, (f) => {
    f.favorites = [{ label: 'srv', path, repo: REMOTE }]
    f.sessions = []
  })
  return { s, path, configDir: accountDir, repo, calls }
}

const chunk = (r: Receiver, extra: object) => command(r.s, 'handoffReceive', { sessionId: SID, targetPath: r.path, git: {}, ...extra })

describe('handoffPrepare', () => {
  function source(over: Partial<FakeRepo> = {}) {
    const path = shortDir()
    const repo: FakeRepo = {
      repo: true,
      status: ' M a.ts\n?? new.ts\n',
      head: HEAD,
      branch: 'main',
      remote: REMOTE,
      pushed: true,
      untracked: ['new.ts'],
      ...over,
    }
    const calls: GitCall[] = []
    const s = setup({ handoff: { git: fakeGit({ [path]: repo }, calls), configDir: () => '/c' } })
    return { s, path, calls }
  }

  test('reports the source state of a live session without pushing unless asked', async () => {
    const { s, path, calls } = source()
    s.fakes.sessions = [session({ sessionId: SID, cwd: path })]
    const state = dataOf(await command(s, 'handoffPrepare', { sessionId: SID })) as { repo: boolean; changes: number; wipRef?: string }
    expect(state).toMatchObject({ repo: true, changes: 1, branch: 'main', head: HEAD })
    expect(state.wipRef).toBeUndefined()
    expect(calls.some((c) => c.args[0] === 'push')).toBe(false)
  })

  test('a stored session of an ended conversation is read from its stored cwd and pushes a wip commit when asked', async () => {
    const { s, path, calls } = source()
    s.fakes.stored[SID] = path
    const state = dataOf(await command(s, 'handoffPrepare', { sessionId: SID, wip: true })) as { wipSha: string; wipRef: string }
    expect(state.wipRef.startsWith('scherff/wip/')).toBe(true)
    expect(state.wipSha).toBe(WIP)
    expect(calls.filter((c) => c.args[0] === 'push')).toHaveLength(1)
  })

  test('a clean pushed repo needs no wip even when asked', async () => {
    const { s, path, calls } = source({ status: '', untracked: [] })
    s.fakes.stored[SID] = path
    const state = dataOf(await command(s, 'handoffPrepare', { sessionId: SID, wip: true })) as { wipRef?: string }
    expect(state.wipRef).toBeUndefined()
    expect(calls.some((c) => c.args[0] === 'push')).toBe(false)
  })

  test('an ended live session falls back to the stored cwd and an unknown or malformed session is refused', async () => {
    const { s, path } = source()
    s.fakes.sessions = [session({ sessionId: SID, cwd: '/gone', status: 'ended', connected: false })]
    s.fakes.stored[SID] = path
    expect((dataOf(await command(s, 'handoffPrepare', { sessionId: SID })) as { repo: boolean }).repo).toBe(true)
    s.fakes.stored = {}
    expect(errorOf(await command(s, 'handoffPrepare', { sessionId: SID }))).toEqual({ code: 'unknown_session', params: { session: SID } })
    expect(errorOf(await command(s, 'handoffPrepare', { sessionId: '../etc' }))).toEqual({ code: 'invalid_command', params: { field: 'sessionId' } })
  })
})

describe('handoffReceive', () => {
  test('transcript chunks add up and report how many lines were received', async () => {
    const r = receiver()
    expect(dataOf(await chunk(r, { transferId: 't1', lines: [userLine('a'), userLine('b')] }))).toEqual({ received: 2 })
    expect(dataOf(await chunk(r, { transferId: 't1', lines: [userLine('c')] }))).toEqual({ received: 3 })
  })

  test('chunks without a transfer id, and a final step without a stored transfer, are refused', async () => {
    const r = receiver()
    expect(errorOf(await chunk(r, { lines: [userLine('a')] })).code).toBe('handoff_no_transfer')
    expect(errorOf(await chunk(r, { transferId: 'never' })).code).toBe('handoff_no_transfer')
    expect(errorOf(await chunk(r, {})).code).toBe('handoff_no_transfer')
    expect(r.s.fakes.called('resume')).toEqual([])
  })

  test('a check only validates the target and touches nothing', async () => {
    const r = receiver()
    expect(dataOf(await chunk(r, { check: true, git: { branch: 'main', sha: HEAD } }))).toEqual({})
    expect(r.calls.some((c) => c.args[0] === 'checkout')).toBe(false)
    r.repo.status = ' M dirty.txt\n'
    expect(errorOf(await chunk(r, { check: true, git: { branch: 'main', sha: HEAD } })).code).toBe('handoff_dirty_target')
  })

  test('places the rewritten transcript under the account config dir, checks out, resumes and records the account', async () => {
    const r = receiver()
    await chunk(r, { transferId: 't1', lines: [userLine('hello'), JSON.stringify({ type: 'scherff-omitted', bytes: 99 })] })
    const out = dataOf(await chunk(r, { transferId: 't1', git: { branch: 'main', sha: HEAD }, accountId: 'h2' })) as {
      dropped: number
      git: { branch: string; sha: string; detached: boolean }
    }
    expect(out).toEqual({ dropped: 1, git: { branch: 'main', sha: HEAD, detached: false } })
    const placed = join(r.configDir, 'projects', encodeCwd(r.path), `${SID}.jsonl`)
    expect(readFileSync(placed, 'utf8')).toBe(`${userLine('hello', r.path)}\n`)
    expect(r.s.fakes.calls.filter((c) => c[0] === 'resume' || c[0] === 'setAccount')).toEqual([
      ['resume', r.path, SID, 'h2'],
      ['setAccount', SID, 'h2'],
    ])
    expect(errorOf(await chunk(r, { transferId: 't1' })).code).toBe('handoff_no_transfer')
  })

  test('the handoff name reaches the resumed pane', async () => {
    const r = receiver()
    await chunk(r, { transferId: 't1', lines: [userLine('hello')] })
    await chunk(r, { transferId: 't1', name: 'plan 2' })
    expect(r.s.fakes.called('resume')).toEqual([['resume', r.path, SID, undefined, 'plan 2']])
  })

  test('an existing transcript is backed up and no account means nothing is recorded', async () => {
    const r = receiver()
    await chunk(r, { transferId: 't1', lines: [userLine('one')] })
    await chunk(r, { transferId: 't1' })
    await chunk(r, { transferId: 't2', lines: [userLine('two')] })
    const second = dataOf(await chunk(r, { transferId: 't2' })) as { backup: string }
    expect(second.backup).toBe(`${join(r.configDir, 'projects', encodeCwd(r.path), `${SID}.jsonl`)}.bak-1000`)
    expect(r.s.fakes.called('setAccount')).toEqual([])
  })

  test('a resume failure names the checked out ref and the launcher message', async () => {
    const r = receiver()
    r.s.fakes.failResume = true
    await chunk(r, { transferId: 't1', lines: [userLine('x')] })
    const e = errorOf(await chunk(r, { transferId: 't1', git: { branch: 'main', sha: HEAD } }))
    expect(e).toEqual({ code: 'handoff_resume_failed', params: { branch: 'main', sha: HEAD, detached: 0 }, detail: 'resume failed' })
    expect(r.s.fakes.called('setAccount')).toEqual([])
  })

  test('a resume failure without a checkout still reports the launcher message', async () => {
    const r = receiver()
    r.s.fakes.failResume = true
    await chunk(r, { transferId: 't1', lines: [userLine('x')] })
    expect(errorOf(await chunk(r, { transferId: 't1' }))).toEqual({ code: 'handoff_resume_failed', detail: 'resume failed' })
  })

  test('refuses a conversation that is already open here, a relative path and a foreign directory', async () => {
    const r = receiver()
    await chunk(r, { transferId: 't1', lines: [userLine('x')] })
    r.s.fakes.sessions = [session({ sessionId: SID })]
    expect(errorOf(await chunk(r, { transferId: 't1' })).code).toBe('session_open')
    expect(errorOf(await command(r.s, 'handoffReceive', { sessionId: SID, targetPath: 'rel/dir', git: {} })).code).toBe('invalid_command')
    expect(errorOf(await command(r.s, 'handoffReceive', { sessionId: SID, targetPath: '/etc', git: {} })).code).toBe('cwd_refused')
    expect(errorOf(await command(r.s, 'handoffReceive', { sessionId: 'bad id', targetPath: r.path, git: {} })).code).toBe('invalid_command')
    done(await command(r.s, 'stop', { tag: 'tag-1' }))
  })
})
