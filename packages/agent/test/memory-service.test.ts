import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MEMORY_DEFAULTS, type MemorySettings, type MemoryStatus } from '@scherff/protocol'
import {
  MEMORY_PUSH_DEBOUNCE_MS,
  MemoryService,
  RULES_FILE,
  RULES_REFERENCE,
  conflictNote,
  effectiveRollover,
  hubRepoUrl,
  rulesText,
  runGit,
  type RunGit,
} from '../src/index'
import { ManualClock } from './support/core'
import { failureOf } from './support/failure'
import { allowRealGitTime, git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const NET_MS = 20_000
const MEM = 'projects/-a/memory'

interface Box {
  home: string
  service: MemoryService
  clock: ManualClock
  sent: MemoryStatus[]
  accounts: { id: string; dir: string }[]
  calls: string[][]
}

function settingsFor(url: string): MemorySettings {
  return { ...MEMORY_DEFAULTS, source: { kind: 'git', url }, rules: false }
}

function box(name: string, home = shortDir(), gitRunner: RunGit = runGit, codex = false): Box {
  const clock = new ManualClock()
  const sent: MemoryStatus[] = []
  const accounts: { id: string; dir: string }[] = []
  const calls: string[][] = []
  const recording: RunGit = (cwd, args, env, timeoutMs) => {
    calls.push(args)
    return gitRunner(cwd, args, env, timeoutMs)
  }
  const service = new MemoryService({
    userHome: home,
    machine: name,
    hubUrl: 'wss://hub.example/agent',
    token: 'machine-token',
    git: recording,
    clock,
    netTimeoutMs: NET_MS,
    claudeAccounts: () => accounts,
    geminiConfigured: () => false,
    codexConfigured: () => codex,
    send: (status) => sent.push(status),
    onError: (e) => {
      throw e
    },
  })
  return { home, service, clock, sent, accounts, calls }
}

async function bare(): Promise<string> {
  const root = shortDir()
  const remote = join(root, 'remote.git')
  await git(root, 'init', '-q', '--bare', '--initial-branch=main', remote)
  return remote
}

function write(b: Box, path: string, text: string): void {
  const full = join(b.home, '.claude', path)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, text)
}

async function join_(b: Box, remote: string): Promise<void> {
  b.service.apply(settingsFor(remote))
  await b.service.settled()
}

async function push(b: Box): Promise<void> {
  b.service.turnEnded()
  b.clock.advance(MEMORY_PUSH_DEBOUNCE_MS)
  await b.service.settled()
}

async function pull(b: Box): Promise<void> {
  b.service.sessionStart()
  await b.service.settled()
}

async function remoteCommits(remote: string): Promise<number> {
  return Number(await git(remote, 'rev-list', '--count', 'main'))
}

async function conflicted(): Promise<{ remote: string; a: Box; b: Box }> {
  const remote = await bare()
  const a = box('a')
  const b = box('b')
  await join_(a, remote)
  await join_(b, remote)
  write(a, `${MEM}/x.md`, 'base\n')
  await push(a)
  await pull(b)
  write(a, `${MEM}/x.md`, 'from a\n')
  await push(a)
  write(b, `${MEM}/x.md`, 'from b\n')
  await push(b)
  return { remote, a, b }
}

describe('memory service', () => {
  test('an edit starts from the shared copy, reaches the other machine and is refused when the folder is not shared', async () => {
    const remote = await bare()
    const a = box('a')
    const b = box('b')
    expect((await failureOf(a.service.edit(['skills/'], () => undefined))).code).toBe('memory_not_configured')
    await join_(a, remote)
    await join_(b, remote)
    write(a, 'skills/one/SKILL.md', 'one')
    await push(a)
    const seen = await b.service.edit(['skills/'], (dir) => {
      write(b, 'skills/two/SKILL.md', 'two')
      return existsSync(join(dir, 'skills/one/SKILL.md'))
    })
    expect(seen).toBe(true)
    await pull(a)
    expect(existsSync(join(a.home, '.claude/skills/two/SKILL.md'))).toBe(true)
    const narrow = await bare()
    const c = box('c')
    write(c, '.gitignore', '/*\n!/.gitignore\n!/CLAUDE.md\n')
    await join_(c, narrow)
    expect(await failureOf(c.service.edit(['skills/'], () => undefined))).toMatchObject({ code: 'plugin_not_shared', params: { paths: 'skills/' } })
  })

  test('an edit is refused while the memory is in conflict', async () => {
    const { b } = await conflicted()
    expect((await failureOf(b.service.edit(['skills/'], () => undefined))).code).toBe('plugin_memory_not_synced')
  })

  test('switching the jobs setting rewrites the rules file and keeps the memory files as written', async () => {
    const remote = await bare()
    const b = box('m')
    write(b, 'CLAUDE.md', 'mine\n')
    const rules = (): string => readFileSync(join(b.home, '.claude', RULES_FILE), 'utf8')
    b.service.apply({ ...settingsFor(remote), rules: true, jobs: true })
    await b.service.settled()
    expect(rules()).toBe(rulesText(true))
    b.service.apply({ ...settingsFor(remote), rules: true, jobs: false })
    await b.service.settled()
    expect(rules()).toBe(rulesText(false))
    expect(readFileSync(join(b.home, '.claude', 'CLAUDE.md'), 'utf8')).toBe(`mine\n\n${RULES_REFERENCE}\n`)
  })

  test('unset settings run no git and keep the agent json rollover', async () => {
    const b = box('m')
    const local = { thresholdTokens: 200_000, helloTimeoutMs: 90_000 }
    b.service.apply(null)
    expect(b.service.sessionStart()).toBeUndefined()
    b.service.turnEnded()
    b.service.accountsChanged()
    b.clock.advance(MEMORY_PUSH_DEBOUNCE_MS * 2)
    await b.service.settled()
    expect(b.calls).toEqual([])
    expect(existsSync(join(b.home, '.claude'))).toBe(false)
    expect(readdirSync(b.home)).toEqual([])
    expect(b.service.status().state).toBe('off')
    expect(effectiveRollover(null, local)).toBe(local)
  })

  test('a git source joins, syncs, wires a claude account and reports synced with access', async () => {
    const remote = await bare()
    const b = box('m')
    const dir = join(b.home, 'accounts', 'a1')
    mkdirSync(dir, { recursive: true })
    b.accounts.push({ id: 'a1', dir })
    await join_(b, remote)
    const status = b.service.status()
    expect(status.state).toBe('synced')
    expect(status.access).toBe(true)
    expect(status.syncedAt).toBe(b.clock.now())
    expect(status.blockers).toEqual([])
    expect(lstatSync(join(dir, 'CLAUDE.md')).isSymbolicLink()).toBe(true)
    expect(b.sent.at(-1)).toEqual(status)
    expect(await remoteCommits(remote)).toBe(1)
  })

  test('the hub source uses the hub url and the machine token header', () => {
    expect(hubRepoUrl('wss://h.example/agent')).toBe('https://h.example/agent/memory.git')
    expect(hubRepoUrl('ws://127.0.0.1:8080/agent')).toBe('http://127.0.0.1:8080/agent/memory.git')
  })

  test('a burst of turns makes one push after the debounce', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    const before = await remoteCommits(remote)
    write(b, `${MEM}/y.md`, 'fact\n')
    b.service.turnEnded()
    b.service.turnEnded()
    b.service.turnEnded()
    b.clock.advance(MEMORY_PUSH_DEBOUNCE_MS - 1)
    await b.service.settled()
    expect(await remoteCommits(remote)).toBe(before)
    b.clock.advance(1)
    await b.service.settled()
    expect(await remoteCommits(remote)).toBe(before + 1)
  })

  test('session start returns at once even when git hangs', () => {
    const hang: RunGit = () => new Promise(() => undefined)
    const b = box('m', shortDir(), hang)
    b.service.apply(settingsFor('/nowhere.git'))
    expect(b.service.sessionStart()).toBeUndefined()
    expect(b.service.status().state).toBe('joining')
  })

  test('in conflict the session start returns the note and syncing stops until it clears', async () => {
    const { remote, b } = await conflicted()
    expect(b.service.status().state).toBe('conflict')
    const note = b.service.sessionStart()
    expect(note).toBe(conflictNote([`${MEM}/x.md`]))
    await b.service.settled()
    const head = await git(remote, 'rev-parse', 'main')
    b.service.turnEnded()
    b.clock.advance(MEMORY_PUSH_DEBOUNCE_MS)
    await b.service.settled()
    expect(await git(remote, 'rev-parse', 'main')).toBe(head)
    expect(b.service.status().state).toBe('conflict')
    const dir = join(b.home, '.claude')
    await git(dir, '-c', 'core.editor=true', 'pull', '--rebase', '-q').catch(() => undefined)
    writeFileSync(join(dir, MEM, 'x.md'), 'from a\nfrom b\n')
    await git(dir, 'add', `${MEM}/x.md`)
    await git(dir, '-c', 'core.editor=true', 'rebase', '--continue')
    await git(dir, 'push', '-q', 'scherff', 'HEAD:refs/heads/main')
    b.service.sessionStart()
    await b.service.settled()
    expect(b.service.status().state).toBe('synced')
    expect(b.service.sessionStart()).toBeUndefined()
    await b.service.settled()
  })

  test('a restarted service finds the conflict again and keeps the local commit', async () => {
    const { remote, b } = await conflicted()
    const dir = join(b.home, '.claude')
    const localHead = await git(dir, 'rev-parse', 'HEAD')
    const remoteHead = await git(remote, 'rev-parse', 'main')
    const again = box('b', b.home)
    again.service.apply(settingsFor(remote))
    await again.service.settled()
    expect(again.service.status().state).toBe('conflict')
    expect(again.service.sessionStart()).toBe(conflictNote([`${MEM}/x.md`]))
    await again.service.settled()
    expect(await git(dir, 'rev-parse', 'HEAD')).toBe(localHead)
    expect(await git(remote, 'rev-parse', 'main')).toBe(remoteHead)
    expect(readFileSync(join(dir, MEM, 'x.md'), 'utf8')).toBe('from b\n')
    expect(existsSync(join(dir, '.git', 'rebase-merge'))).toBe(false)
  })

  test('an account added later is wired and a real folder in it is reported as a blocker', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    const dir = join(b.home, 'accounts', 'a2')
    mkdirSync(join(dir, 'skills'), { recursive: true })
    writeFileSync(join(dir, 'skills', 'mine.md'), 'mine\n')
    b.accounts.push({ id: 'a2', dir })
    b.service.accountsChanged()
    await b.service.settled()
    const blockers = b.service.status().blockers
    expect(blockers).toHaveLength(1)
    expect(blockers[0]).toMatchObject({ provider: 'claude', accountId: 'a2', entry: 'skills', kind: 'dir', files: 1 })
    expect(lstatSync(join(dir, 'CLAUDE.md')).isSymbolicLink()).toBe(true)
    expect(lstatSync(join(dir, 'skills')).isDirectory()).toBe(true)
    const moved = await b.service.moveLink({ provider: 'claude', accountId: 'a2', entry: 'skills' })
    expect(existsSync(moved.backup)).toBe(true)
    expect(lstatSync(join(dir, 'skills')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(b.home, '.claude', 'skills', 'mine.md'), 'utf8')).toBe('mine\n')
    expect(b.service.status().blockers).toEqual([])
  })

  test('skills are linked into the agents folder after the join and again after a pull, and a removed skill loses its link', async () => {
    const remote = await bare()
    const b = box('m')
    write(b, 'skills/alpha/SKILL.md', 'a\n')
    await join_(b, remote)
    const link = join(b.home, '.agents', 'skills', 'alpha')
    expect(readlinkSync(link)).toBe(join(b.home, '.claude', 'skills', 'alpha'))
    expect(b.service.status().skillBlockers).toEqual([])
    write(b, 'skills/beta/SKILL.md', 'b\n')
    await pull(b)
    expect(readdirSync(join(b.home, '.agents', 'skills')).sort()).toEqual(['alpha', 'beta'])
    rmSync(join(b.home, '.claude', 'skills', 'alpha'), { recursive: true })
    await pull(b)
    expect(readdirSync(join(b.home, '.agents', 'skills'))).toEqual(['beta'])
  })

  test('with the skills setting off nothing is linked and the agents folder is not created', async () => {
    const remote = await bare()
    const b = box('m')
    write(b, 'skills/alpha/SKILL.md', 'a\n')
    b.service.apply({ ...settingsFor(remote), skills: false })
    await b.service.settled()
    expect(existsSync(join(b.home, '.agents'))).toBe(false)
    expect(b.service.status().skillBlockers).toEqual([])
  })

  test('with the memory source off nothing is linked', async () => {
    const b = box('m')
    write(b, 'skills/alpha/SKILL.md', 'a\n')
    b.service.apply({ ...MEMORY_DEFAULTS, source: { kind: 'off' } })
    await b.service.settled()
    expect(existsSync(join(b.home, '.agents'))).toBe(false)
  })

  test('a real skill folder with the same name as a shared skill is reported, move and link refuses while the files differ and links once they match', async () => {
    const remote = await bare()
    const b = box('m')
    mkdirSync(join(b.home, '.agents', 'skills', 'mine'), { recursive: true })
    writeFileSync(join(b.home, '.agents', 'skills', 'mine', 'SKILL.md'), 'mine\n')
    await join_(b, remote)
    expect(b.service.status().skillBlockers).toEqual([])
    write(b, 'skills/mine/SKILL.md', 'shared\n')
    await pull(b)
    expect(b.service.status().skillBlockers).toMatchObject([{ provider: 'agents', entry: 'mine', kind: 'dir', files: 1 }])
    expect(lstatSync(join(b.home, '.agents', 'skills', 'mine')).isDirectory()).toBe(true)
    expect((await failureOf(b.service.moveLink({ provider: 'agents', accountId: 'default', entry: 'mine' }))).code).toBe('memory_move_conflict')
    expect(readFileSync(join(b.home, '.agents', 'skills', 'mine', 'SKILL.md'), 'utf8')).toBe('mine\n')
    writeFileSync(join(b.home, '.claude', 'skills', 'mine', 'SKILL.md'), 'mine\n')
    const moved = await b.service.moveLink({ provider: 'agents', accountId: 'default', entry: 'mine' })
    expect(existsSync(moved.backup)).toBe(true)
    expect(readlinkSync(join(b.home, '.agents', 'skills', 'mine'))).toBe(join(b.home, '.claude', 'skills', 'mine'))
    expect(b.service.status().skillBlockers).toEqual([])
  })

  test('move and link for a skill moves a folder that only the agents folder has', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    mkdirSync(join(b.home, '.agents', 'skills', 'solo'), { recursive: true })
    writeFileSync(join(b.home, '.agents', 'skills', 'solo', 'SKILL.md'), 'solo\n')
    await b.service.moveLink({ provider: 'agents', accountId: 'default', entry: 'solo' })
    expect(readFileSync(join(b.home, '.claude', 'skills', 'solo', 'SKILL.md'), 'utf8')).toBe('solo\n')
    expect(readlinkSync(join(b.home, '.agents', 'skills', 'solo'))).toBe(join(b.home, '.claude', 'skills', 'solo'))
  })

  test('move and link for a skill refuses paths and hidden names', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    for (const entry of ['../x', 'a/b', '.hidden', '..']) {
      expect((await failureOf(b.service.moveLink({ provider: 'agents', accountId: 'default', entry }))).code).toBe('invalid_command')
    }
    expect((await failureOf(b.service.moveLink({ provider: 'agents', accountId: 'other', entry: 'x' }))).code).toBe('invalid_command')
  })

  test('Codex reads the shared instructions once it is installed, and a differing file of its own stays until it is merged', async () => {
    const remote = await bare()
    const b = box('m', shortDir(), runGit, true)
    const own = join(b.home, '.codex', 'AGENTS.md')
    mkdirSync(join(b.home, '.codex'), { recursive: true })
    writeFileSync(own, 'own\n')
    await join_(b, remote)
    expect(b.service.status().blockers).toEqual([{ provider: 'codex', accountId: 'default', entry: 'AGENTS.md', kind: 'file', files: 1, bytes: 4 }])
    expect((await failureOf(b.service.moveLink({ provider: 'codex', accountId: 'default', entry: 'AGENTS.md' }))).code).toBe('memory_move_conflict')
    expect((await failureOf(b.service.moveLink({ provider: 'codex', accountId: 'default', entry: 'auth.json' }))).code).toBe('invalid_command')
    writeFileSync(own, readFileSync(join(b.home, '.claude', 'GEMINI.md')))
    await b.service.moveLink({ provider: 'codex', accountId: 'default', entry: 'AGENTS.md' })
    expect(readlinkSync(own)).toBe(join(b.home, '.claude', 'GEMINI.md'))
    expect(b.service.status().blockers).toEqual([])
  })

  test('move and link for a gemini file is refused before the memory is joined', async () => {
    const b = box('m')
    expect((await failureOf(b.service.moveLink({ provider: 'gemini', accountId: 'default', entry: 'GEMINI.md' }))).code).toBe('memory_not_configured')
    expect(b.calls).toEqual([])
  })

  test('move and link refuses an entry outside the shared set', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    b.accounts.push({ id: 'a1', dir: join(b.home, 'accounts', 'a1') })
    expect((await failureOf(b.service.moveLink({ provider: 'claude', accountId: 'a1', entry: '.credentials.json' }))).code).toBe('invalid_command')
  })
})
