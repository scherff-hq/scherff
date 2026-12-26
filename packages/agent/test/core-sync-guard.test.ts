import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { runGit, type AgentCore } from '../src/index'
import { command, dataOf, done, errorOf, first, sendCommand, session, tick, ticks, waitResult, type CoreSetup } from './support/core'
import { allowRealGitTime, git, repos } from './support/git'
import { cleanupDirs } from './support/sessions'
import { SRV_TARGET, favoriteSetup, gate, snapshotFromA, withGit } from './support/sync'

afterAll(cleanupDirs)
allowRealGitTime()

describe('refusal with a live session', () => {
  test('a live session at the path, in a subfolder or around it refuses syncApply before any git write', async () => {
    const { a, b } = await repos()
    const target = await snapshotFromA(a)
    const writes: string[][] = []
    const reads = new Set(['rev-parse', 'remote', 'status', 'ls-files', 'ls-tree', '--no-optional-locks', 'symbolic-ref', 'for-each-ref', 'config'])
    const watched: typeof runGit = (cwd, args, env, ms) => {
      if (!reads.has(args[0] ?? '')) writes.push(args)
      return runGit(cwd, args, env, ms)
    }
    const s = favoriteSetup([b], withGit(watched))
    mkdirSync(join(b, 'sub'))
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    for (const cwd of [b, join(b, 'sub'), join(b, '..')]) {
      s.fakes.sessions = [session({ cwd })]
      for (const backupFirst of [true, false]) {
        expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst })).code).toBe('sync_busy')
      }
    }
    expect(writes).toEqual([])
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
    s.fakes.sessions = [session({ cwd: b, connected: false }), session({ tag: 'tag-2', cwd: b, status: 'ended' }), session({ tag: 'tag-3', cwd: `${b}-other` })]
    expect((dataOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })) as { git: { sha: string } }).git.sha).toBe(target.sha)
    expect(readFileSync(join(b, 'two.txt'), 'utf8')).toBe('two from a\n')
  })

  test('a session that connects during the preflight refuses syncApply before the discard', async () => {
    const { a, b } = await repos()
    const target = await snapshotFromA(a)
    let connect: () => void = () => undefined
    const wrapped: typeof runGit = (cwd, args, env, ms) => {
      if (args[0] === 'fetch' && cwd === b) connect()
      return runGit(cwd, args, env, ms)
    }
    const s = favoriteSetup([b], withGit(wrapped))
    connect = () => (s.fakes.sessions = [session({ cwd: b })])
    const head = await git(b, 'rev-parse', 'HEAD')
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })).code).toBe('sync_busy')
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(head)
    s.fakes.sessions = []
    await git(b, 'checkout', '-q', '--', 'one.txt')
    expect(errorOf(await command(s, 'syncApply', { path: b, target })).code).toBe('sync_busy')
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(head)
  })
})

describe('cancelling a terminal sync', () => {
  test('a cancelled terminal sync refuses a later syncApply before any git call', async () => {
    const calls: string[][] = []
    const demo = mkdtempSync(join(tmpdir(), 'sch-cancel-'))
    const s = favoriteSetup(
      [demo],
      withGit((_c, args) => (calls.push(args), Promise.resolve({ code: 1, out: 'x' }))),
    )
    const pending = s.core.terminalSync(demo)
    await ticks(5)
    const sent = first(s.received, 'syncRequest')
    await s.core.cancelTerminalSync(`${demo}/`)
    const args = { path: demo, target: SRV_TARGET, backupFirst: true }
    expect(errorOf(await command(s, 'syncApply', args)).code).toBe('sync_cancelled')
    expect(errorOf(await command(s, 'syncApply', { ...args, backupFirst: false })).code).toBe('sync_cancelled')
    expect(calls).toEqual([])
    s.hub.send({ type: 'syncReply', requestId: sent.requestId })
    await pending
    await command(s, 'syncApply', args)
    expect(calls.length).toBeGreaterThan(0)
  })

  test('a cancel without a pending terminal sync marks nothing', async () => {
    const calls: string[][] = []
    const demo = mkdtempSync(join(tmpdir(), 'sch-cancel-'))
    const s = favoriteSetup(
      [demo],
      withGit((_c, args) => (calls.push(args), Promise.resolve({ code: 1, out: 'x' }))),
    )
    await s.core.cancelTerminalSync(demo)
    await command(s, 'syncApply', { path: demo, target: SRV_TARGET })
    expect(calls.length).toBeGreaterThan(0)
  })

  test('a cancel during the preflight aborts before the discard and keeps the local work', async () => {
    const { a, b } = await repos()
    const target = await snapshotFromA(a)
    const link: { core?: AgentCore } = {}
    let cancelling: Promise<void> | undefined
    let cancelDone = false
    const wrapped: typeof runGit = (cwd, args, env, ms) => {
      if (args[0] === 'fetch' && cwd === b && cancelling === undefined) cancelling = link.core?.cancelTerminalSync(b).then(() => void (cancelDone = true))
      return runGit(cwd, args, env, ms)
    }
    const s = favoriteSetup([b], withGit(wrapped))
    link.core = s.core
    const head = await git(b, 'rev-parse', 'HEAD')
    writeFileSync(join(b, 'one.txt'), 'local b\n')
    void s.core.terminalSync(b)
    await ticks(5)
    expect(errorOf(await command(s, 'syncApply', { path: b, target, backupFirst: true })).code).toBe('sync_cancelled')
    await cancelling
    expect(cancelDone).toBe(true)
    expect(readFileSync(join(b, 'one.txt'), 'utf8')).toBe('local b\n')
    expect(await git(b, 'rev-parse', 'HEAD')).toBe(head)
    expect(await git(b, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
  })

  test('a cancel during the checkout resolves only after the apply settles', async () => {
    const { a, b } = await repos()
    const target = await snapshotFromA(a)
    const g = gate()
    const progress = { checkingOut: false }
    const wrapped: typeof runGit = async (cwd, args, env, ms) => {
      if (args[0] === 'checkout' && cwd === b) {
        progress.checkingOut = true
        await g.wait
      }
      return runGit(cwd, args, env, ms)
    }
    const s = favoriteSetup([b], withGit(wrapped))
    void s.core.terminalSync(b)
    await ticks(5)
    const result = command(s, 'syncApply', { path: b, target, backupFirst: true })
    for (let i = 0; i < 3000 && !progress.checkingOut; i++) await tick()
    expect(progress.checkingOut).toBe(true)
    let cancelDone = false
    const cancelling = s.core.cancelTerminalSync(b).then(() => void (cancelDone = true))
    await ticks(20)
    expect(cancelDone).toBe(false)
    g.open()
    expect((dataOf(await result) as { git: { sha: string; detached: boolean } }).git).toMatchObject({ sha: target.sha, detached: true })
    await cancelling
    expect(readFileSync(join(b, 'two.txt'), 'utf8')).toBe('two from a\n')
  })
})

describe('serialising syncs per path', () => {
  test('a second syncApply on the same path waits for the first', async () => {
    const demo = mkdtempSync(join(tmpdir(), 'sch-ap-'))
    const other = mkdtempSync(join(tmpdir(), 'sch-ap-'))
    const g = gate()
    const calls: string[] = []
    const git2 = async (cwd: string, args: string[]) => {
      calls.push(`${cwd} ${args[0] ?? ''}`)
      await g.wait
      return { code: 1, out: 'boom' }
    }
    const s = favoriteSetup([demo, other], withGit(git2))
    const args = (path: string) => ({ path, target: { sha: 'a'.repeat(40), wip: true, refs: ['scherff/wip/mac/main'] } })
    const ids = [sendCommand(s.hub, 'syncApply', args(demo)), sendCommand(s.hub, 'syncApply', args(`${demo}/`)), sendCommand(s.hub, 'syncApply', args(other))]
    await ticks(10)
    expect(calls.filter((c) => c.startsWith(demo)).length).toBe(1)
    expect(calls.filter((c) => c.startsWith(`${other} `)).length).toBe(1)
    g.open()
    for (const id of ids) await waitResult(s.received, id)
    expect(calls.filter((c) => c.startsWith(demo)).length).toBe(2)
  })

  test('a failed apply does not block the next one on the same path', async () => {
    const demo = mkdtempSync(join(tmpdir(), 'sch-ap-'))
    const calls: string[] = []
    const s = favoriteSetup(
      [demo],
      withGit((_c, args) => (calls.push(args[0] ?? ''), Promise.resolve({ code: 1, out: 'boom' }))),
    )
    const args = { path: demo, target: SRV_TARGET }
    expect(errorOf(await command(s, 'syncApply', args)).code).toBe('handoff_no_repo')
    const before = calls.length
    expect(errorOf(await command(s, 'syncApply', args)).code).toBe('handoff_no_repo')
    expect(calls.length).toBeGreaterThan(before)
  })

  test('launch and resume wait for an in-flight syncApply on the same path', async () => {
    const demo = mkdtempSync(join(tmpdir(), 'sch-ap-'))
    const g = gate()
    const s = favoriteSetup(
      [demo],
      withGit(async () => (await g.wait, { code: 1, out: 'boom' })),
    )
    s.fakes.stored = { 'sid-9': demo }
    const apply = sendCommand(s.hub, 'syncApply', { path: demo, target: { sha: 'a'.repeat(40), wip: true, refs: ['scherff/wip/mac/main'] } })
    await tick()
    const launch = sendCommand(s.hub, 'launch', { provider: 'claude', cwd: `${demo}/` })
    const resume = sendCommand(s.hub, 'resume', { provider: 'claude', cwd: demo, sessionId: 'sid-9' })
    await ticks(10)
    expect([...s.fakes.called('startNew'), ...s.fakes.called('resume')]).toEqual([])
    g.open()
    for (const id of [apply, launch, resume]) await waitResult(s.received, id)
    expect(s.fakes.calls.filter((c) => c[0] === 'startNew' || c[0] === 'resume').map((c) => c[0])).toEqual(['startNew', 'resume'])
  })
})

describe('worktree permission', () => {
  const remotes = (map: Record<string, string>) => (cwd: string, args: string[]) => {
    if (args[0] !== 'remote') return Promise.resolve({ code: 0, out: '' })
    const url = map[cwd]
    return Promise.resolve(url === undefined ? { code: 2, out: '' } : { code: 0, out: `${url}\n` })
  }

  function dirs(...names: string[]): string[] {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'sch-wt-')))
    return names.map((name) => {
      const path = join(root, name)
      mkdirSync(path)
      return path
    })
  }

  const refused = (path: string) => ({ code: 'cwd_refused' as const, params: { cwd: path } })

  async function allowed(s: CoreSetup, name: string, args: object): Promise<boolean> {
    const r = await command(s, name, args)
    return r.ok || r.error.code !== 'cwd_refused'
  }

  const demoFavorite = (path = '/nowhere/demo') => [{ label: 'demo', path, repo: 'git@github.com:o/demo.git' }]

  test('a known session cwd with the favorite origin is allowed, an arbitrary directory is not', async () => {
    const [demo = '', wt = '', other = '', stray = ''] = dirs('demo', 'wt', 'other', 'stray')
    const s = favoriteSetup([], withGit(remotes({ [wt]: 'https://github.com/o/demo', [other]: 'git@github.com:o/else.git' })))
    s.fakes.favorites = demoFavorite(demo)
    s.fakes.sessions = [session({ cwd: wt }), session({ tag: 'tag-2', sessionId: 'sid-2', cwd: other })]
    s.core.hello()
    await tick()
    expect(await allowed(s, 'localWork', { path: wt })).toBe(true)
    expect(errorOf(await command(s, 'localWork', { path: other }))).toEqual(refused(other))
    expect(errorOf(await command(s, 'localWork', { path: stray }))).toEqual(refused(stray))
    s.fakes.sessions = [session({ cwd: wt, connected: false })]
    expect(await allowed(s, 'localWork', { path: wt })).toBe(false)
    s.fakes.sessions = [session({ cwd: wt, status: 'ended' })]
    expect(await allowed(s, 'localWork', { path: wt })).toBe(false)
  })

  test('a pending terminal sync allows localWork and syncApply on exactly its cwd until the reply', async () => {
    const [wt = '', sibling = ''] = dirs('wt', 'sibling')
    const origin = 'https://github.com/o/demo'
    const s = favoriteSetup([], withGit(remotes({ [wt]: origin, [sibling]: origin })))
    s.fakes.favorites = demoFavorite()
    const pending = s.core.terminalSync(wt)
    await ticks(5)
    const sent = first(s.received, 'syncRequest')
    expect(await allowed(s, 'localWork', { path: wt })).toBe(true)
    expect(await allowed(s, 'syncApply', { path: wt, target: SRV_TARGET })).toBe(true)
    expect(errorOf(await command(s, 'localWork', { path: sibling }))).toEqual(refused(sibling))
    s.hub.send({ type: 'syncReply', requestId: sent.requestId })
    await pending
    expect(await allowed(s, 'localWork', { path: wt })).toBe(false)
  })

  test('syncPrepare is allowed on a recorded or stored session cwd whose origin is a favorite repo, nowhere else', async () => {
    const [ended = '', stored = '', foreign = '', stray = ''] = dirs('ended', 'stored', 'foreign', 'stray')
    const calls: string[] = []
    const base = remotes({ [ended]: 'https://github.com/o/demo', [stored]: 'git@github.com:o/demo.git', [foreign]: 'git@github.com:o/else.git' })
    const s = favoriteSetup([], { ...withGit((cwd, args) => (calls.push(cwd), base(cwd, args))), storedCwds: () => [stored] })
    s.fakes.favorites = demoFavorite()
    s.fakes.sessions = [
      session({ cwd: ended, status: 'ended', connected: false }),
      session({ tag: 'tag-2', sessionId: 'sid-2', cwd: foreign, connected: false }),
    ]
    expect(await allowed(s, 'syncPrepare', { cwd: ended })).toBe(true)
    expect(await allowed(s, 'syncPrepare', { cwd: stored })).toBe(true)
    expect(await allowed(s, 'syncPrepare', { cwd: foreign })).toBe(false)
    expect(await allowed(s, 'localWork', { path: ended })).toBe(false)
    const before = calls.length
    expect(await allowed(s, 'syncPrepare', { cwd: stray })).toBe(false)
    expect(calls.length).toBe(before)
  })

  test('localWork and syncApply with a sessionId are allowed on that session own recorded cwd', async () => {
    const [wt = ''] = dirs('wt')
    const s = favoriteSetup([], withGit(remotes({})))
    s.fakes.favorites = demoFavorite()
    s.fakes.stored = { 'sid-wt': wt }
    expect(await allowed(s, 'localWork', { path: wt, sessionId: 'sid-wt' })).toBe(true)
    expect(await allowed(s, 'syncApply', { path: wt, sessionId: 'sid-wt', target: SRV_TARGET })).toBe(true)
    expect(await allowed(s, 'localWork', { path: wt, sessionId: 'sid-other' })).toBe(false)
    expect(await allowed(s, 'localWork', { path: wt })).toBe(false)
  })

  test('permission never runs git for a directory that is not a known session', async () => {
    const calls: string[][] = []
    const s = favoriteSetup(
      [],
      withGit((_c, args) => (calls.push(args), Promise.resolve({ code: 2, out: '' }))),
    )
    s.fakes.favorites = demoFavorite()
    await command(s, 'localWork', { path: '/etc' })
    expect(calls).toEqual([])
    done(await command(s, 'launch', { provider: 'claude', cwd: '/nowhere/demo' }))
  })
})
