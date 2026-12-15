import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { GIT_NET_TIMEOUT_MS, type HandoffState } from '@scherff/protocol'
import { checkTarget, checkoutTarget, gitState, pushWip, wipNeeded } from '../src/index'
import { failureOf } from './support/failure'
import { SID, SID8, fakeGit, type FakeRepo, type GitCall } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterEach(cleanupDirs)

const HEAD = 'abc1234def5678900000000000000000000000ff'
const WIP = 'wip0000000000000000000000000000000000001'
const REMOTE = 'https://github.com/e/demo'

function target(): { path: string; repo: FakeRepo; calls: GitCall[]; run: ReturnType<typeof fakeGit> } {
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
  return { path, repo, calls, run: fakeGit({ [path]: repo }, calls) }
}

const lines = (calls: GitCall[]) => calls.map((c) => c.args.join(' '))

function repoState(state: HandoffState): Extract<HandoffState, { repo: true }> {
  if (!state.repo) throw new Error('not a repo')
  return state
}

describe('target checks refuse before anything is touched', () => {
  test('a commit missing on the target remote', async () => {
    const t = target()
    t.repo.known = []
    const failure = await failureOf(checkTarget(t.run, t.path, { branch: 'main', sha: HEAD, remoteUrl: 'git@github.com:e/demo.git' }))
    expect(failure.code).toBe('handoff_no_commit')
    expect(failure.params).toEqual({ sha: HEAD.slice(0, 7) })
    expect(lines(t.calls).some((l) => l.startsWith('checkout'))).toBe(false)
  })

  test('a fetch failure carries the raw git output', async () => {
    const t = target()
    t.repo.fetchFails = true
    const failure = await failureOf(checkTarget(t.run, t.path, { branch: 'main', sha: HEAD }))
    expect(failure.code).toBe('handoff_fetch_failed')
    expect(failure.detail).toBe('could not read from remote')
  })

  test('a missing branch on the remote', async () => {
    const t = target()
    const failure = await failureOf(checkTarget(t.run, t.path, { branch: 'gone' }))
    expect(failure.code).toBe('handoff_no_branch')
    expect(failure.params).toEqual({ branch: 'gone' })
  })

  test('a dirty target', async () => {
    const t = target()
    t.repo.status = ' M local.txt\n'
    expect((await failureOf(checkTarget(t.run, t.path, { branch: 'main', sha: HEAD }))).code).toBe('handoff_dirty_target')
    expect(lines(t.calls).some((l) => l.startsWith('fetch'))).toBe(false)
  })

  test('a target without the same repo is refused with its path', async () => {
    const t = target()
    t.repo.remote = 'git@github.com:e/blog.git'
    const failure = await failureOf(checkTarget(t.run, t.path, { branch: 'main', sha: HEAD, remoteUrl: REMOTE }))
    expect(failure.code).toBe('handoff_no_repo')
    expect(failure.params).toEqual({ path: t.path })
  })

  test('a missing directory', async () => {
    const t = target()
    const missing = join(t.path, 'nope')
    const failure = await failureOf(checkTarget(t.run, missing, { branch: 'main', sha: HEAD }))
    expect(failure.code).toBe('handoff_no_dir')
    expect(failure.params).toEqual({ path: missing })
  })

  test('an empty refs list is refused instead of fetching everything', async () => {
    const t = target()
    const failure = await failureOf(checkTarget(t.run, t.path, { sha: HEAD, wip: true, refs: [] }))
    expect(failure.code).toBe('invalid_command')
    expect(lines(t.calls)).toEqual([])
  })

  test('the fetch and the clean target check run with the network deadline', async () => {
    const t = target()
    expect(await checkTarget(t.run, t.path, { branch: 'main', sha: HEAD })).toBe(HEAD)
    const fetch = t.calls.find((c) => c.args[0] === 'fetch')
    expect(fetch?.timeoutMs).toBe(GIT_NET_TIMEOUT_MS)
  })
})

describe('checkout', () => {
  test('a clean checkout moves the branch forward without force', async () => {
    const t = target()
    const receipt = await checkoutTarget(t.run, t.path, { branch: 'main', sha: HEAD })
    expect(receipt).toEqual({ branch: 'main', sha: HEAD, detached: false })
    const all = lines(t.calls)
    expect(all).toContain('fetch origin')
    expect(all).toContain('checkout main')
    expect(all).toContain(`merge --no-autostash --ff-only ${HEAD}`)
    expect(all.some((l) => l.includes('--force') || l.includes(' -f'))).toBe(false)
  })

  test('a diverged target branch lands on a detached head', async () => {
    const t = target()
    t.repo.diverged = true
    expect(await checkoutTarget(t.run, t.path, { branch: 'main', sha: HEAD })).toEqual({ branch: 'main', sha: HEAD, detached: true })
    expect(lines(t.calls)).toContain(`checkout --detach ${HEAD}`)
  })

  test('a wip target is checked out detached without a branch', async () => {
    const t = target()
    expect(await checkoutTarget(t.run, t.path, { sha: WIP, wip: true })).toEqual({ sha: WIP, detached: true })
    expect(lines(t.calls)).toContain(`checkout --detach ${WIP}`)
  })

  test('a target without branch or sha has nothing to check out', async () => {
    const t = target()
    expect(await checkoutTarget(t.run, t.path, {})).toBeUndefined()
    expect(t.calls).toEqual([])
  })
})

describe('source state and wip push', () => {
  const source = () => {
    const path = shortDir()
    const repo: FakeRepo = { repo: true, status: ' M src/a.ts\n?? new.ts\n', head: HEAD, branch: 'main', remote: REMOTE, pushed: true, untracked: ['new.ts'] }
    const calls: GitCall[] = []
    return { path, repo, calls, run: fakeGit({ [path]: repo }, calls) }
  }

  test('dirty changes go to a wip commit through a temporary index and push with the network deadline', async () => {
    const s = source()
    const state = repoState(await gitState(s.run, s.path))
    expect(state).toMatchObject({ clean: false, changes: 1, untracked: ['new.ts'], untrackedCount: 1, pushed: true, branch: 'main', head: HEAD })
    const pushed = await pushWip(s.run, s.path, SID, state)
    expect(pushed).toEqual({ sha: WIP, ref: `scherff/wip/${SID8}` })
    expect(lines(s.calls).some((l) => l === 'add -A')).toBe(false)
    const add = s.calls.find((c) => c.args.join(' ') === 'add -u')
    expect(add?.env?.GIT_INDEX_FILE).toBeDefined()
    expect(s.calls.find((c) => c.args[0] === 'write-tree')?.env?.GIT_INDEX_FILE).toBe(add?.env?.GIT_INDEX_FILE ?? 'missing')
    expect(s.calls.find((c) => c.args[0] === 'commit-tree')?.args).toContain(HEAD)
    const push = s.calls.find((c) => c.args[0] === 'push')
    expect(push?.args).toEqual(['push', 'origin', `+${WIP}:refs/heads/scherff/wip/${SID8}`])
    expect(push?.timeoutMs).toBe(GIT_NET_TIMEOUT_MS)
    expect(s.calls.some((c) => ['commit', 'stash', 'checkout', 'reset'].includes(c.args[0] ?? ''))).toBe(false)
  })

  test('the untracked option adds them through the same temporary index', async () => {
    const s = source()
    const state = repoState(await gitState(s.run, s.path))
    await pushWip(s.run, s.path, SID, state, true)
    expect(s.calls.find((c) => c.args.join(' ') === 'add -A')?.env?.GIT_INDEX_FILE).toBeDefined()
  })

  test('untracked names are capped at twenty while the count stays whole', async () => {
    const s = source()
    s.repo.untracked = Array.from({ length: 23 }, (_, i) => `weights/w${String(i)}.pt`)
    s.repo.status = '?? weights/\n'
    const state = repoState(await gitState(s.run, s.path))
    expect(state.untracked).toHaveLength(20)
    expect(state.untracked[19]).toBe('weights/w19.pt')
    expect(state.untrackedCount).toBe(23)
    expect(state.clean).toBe(false)
  })

  test('a folder that is not a repo reports so, and a clean pushed tree needs no wip', async () => {
    const s = source()
    expect(await gitState(s.run, join(s.path, 'elsewhere'))).toEqual({ repo: false })
    s.repo.status = ''
    s.repo.untracked = []
    const state = repoState(await gitState(s.run, s.path))
    expect(wipNeeded(state, true)).toBe(false)
    s.repo.pushed = false
    expect(wipNeeded(repoState(await gitState(s.run, s.path)), false)).toBe(true)
  })
})
