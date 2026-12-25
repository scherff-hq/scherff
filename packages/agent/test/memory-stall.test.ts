import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MEMORY_DEFAULTS, MEMORY_LIST_MAX, memoryStatusSchema, type MemorySettings, type MemoryStatus } from '@scherff/protocol'
import { MEMORY_PUSH_DEBOUNCE_MS, MEMORY_STALL_ROUNDS, MemoryService, runGit } from '../src/index'
import { ManualClock } from './support/core'
import { failureOf } from './support/failure'
import { allowRealGitTime, git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const MEM = 'projects/-a/memory'

interface Box {
  home: string
  service: MemoryService
  clock: ManualClock
  sent: MemoryStatus[]
}

function settingsFor(url: string): MemorySettings {
  return { ...MEMORY_DEFAULTS, source: { kind: 'git', url }, rules: false }
}

function box(name: string, home = shortDir()): Box {
  const clock = new ManualClock()
  const sent: MemoryStatus[] = []
  const service = new MemoryService({
    userHome: home,
    machine: name,
    hubUrl: 'wss://hub.example/agent',
    token: 't',
    git: runGit,
    clock,
    netTimeoutMs: 20_000,
    claudeAccounts: () => [],
    geminiConfigured: () => false,
    codexConfigured: () => false,
    send: (status) => sent.push(status),
    onError: (e) => {
      throw e
    },
  })
  return { home, service, clock, sent }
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

describe('what the santral can see', () => {
  test('a status with more paths than the protocol allows is capped so the hub accepts it', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    for (let i = 0; i < MEMORY_LIST_MAX + 8; i++) write(b, `${MEM}/k${String(i)}.md`, `token ghp_${'a'.repeat(36)}\n`)
    await push(b)
    const last = b.sent[b.sent.length - 1]
    expect(last?.secretPaths.length).toBe(MEMORY_LIST_MAX)
    expect(memoryStatusSchema.safeParse(last).success).toBe(true)
  })

  test('a sync that keeps finding the tree busy turns into a visible stalled state and recovers', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    const lock = join(b.home, '.claude', '.git', 'index.lock')
    writeFileSync(lock, '')
    for (let i = 0; i < MEMORY_STALL_ROUNDS; i++) {
      write(b, `${MEM}/x${String(i)}.md`, 'x\n')
      await push(b)
    }
    expect(b.service.status()).toMatchObject({ state: 'error', reason: 'sync_stalled' })
    rmSync(lock)
    await push(b)
    expect(b.service.status().state).toBe('synced')
    expect(b.service.status().reason).toBeUndefined()
  })
})

describe('settings that arrive again', () => {
  test('the same settings on a reconnect do not join again and the status is sent once more', async () => {
    const remote = await bare()
    const b = box('m')
    await join_(b, remote)
    const count = b.sent.length
    b.service.apply(settingsFor(remote))
    await b.service.settled()
    expect(b.sent.length).toBe(count + 1)
    expect(b.sent[count]).toEqual(b.sent[count - 1])
  })

  test('a join conflict survives a restart and the shared text stays', async () => {
    const remote = await bare()
    const a = box('a')
    await join_(a, remote)
    write(a, 'CLAUDE.md', 'shared rules\n')
    await push(a)
    const home = shortDir()
    const first = box('c', home)
    write(first, 'CLAUDE.md', 'mine only\n')
    await join_(first, remote)
    expect(first.service.status().state).toBe('conflict')
    const second = box('c', home)
    await join_(second, remote)
    expect(second.service.status().state).toBe('conflict')
    await push(second)
    expect(second.service.status().state).toBe('conflict')
    expect(await git(remote, 'show', 'main:CLAUDE.md')).toBe('shared rules')
  })
})

describe('handing over from a machine', () => {
  test('the hand-over syncs first so commits other machines pushed are included', async () => {
    const remote = await bare()
    const next = await bare()
    const a = box('a')
    const b = box('b')
    await join_(a, remote)
    await join_(b, remote)
    write(b, `${MEM}/b.md`, 'from b\n')
    await push(b)
    await a.service.handover(next)
    expect(await git(next, 'ls-tree', '-r', '--name-only', 'main')).toContain(`${MEM}/b.md`)
  })

  test('the hand-over is refused while the machine is in conflict', async () => {
    const remote = await bare()
    const next = await bare()
    const a = box('a')
    await join_(a, remote)
    write(a, 'CLAUDE.md', 'shared rules\n')
    await push(a)
    const c = box('c')
    write(c, 'CLAUDE.md', 'mine only\n')
    await join_(c, remote)
    expect((await failureOf(c.service.handover(next))).code).toBe('memory_handover_not_synced')
    expect(await runGit(next, ['for-each-ref']).then((r) => r.out)).toBe('')
  })
})
