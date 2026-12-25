import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { MEMORY_DEFAULTS, type MemoryStatus } from '@scherff/protocol'
import { MemoryRepo, MemoryService, classifyGitFailure, runGit, type RunGit } from '../src/index'
import { ManualClock } from './support/core'
import { allowRealGitTime } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const NET_MS = 20_000
const SSH_URL = 'git@example.invalid:team/memory.git'

function failing(text: string): { code: number; out: string } {
  return { code: 128, out: text }
}

function sshStub(message: string, dir: string): string {
  const path = join(dir, 'fake-ssh')
  writeFileSync(path, `#!/bin/sh\necho '${message}' >&2\nexit 255\n`)
  chmodSync(path, 0o755)
  return path
}

function viaSsh(stub: string): RunGit {
  return (cwd, args, env, timeoutMs) => runGit(cwd, args, { ...env, GIT_SSH_COMMAND: stub }, timeoutMs)
}

describe('classifying why git could not reach the source', () => {
  test('common failures get a named kind', () => {
    const cases: [string, string][] = [
      ['git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.', 'no_ssh_key'],
      ['Host key verification failed.\nfatal: Could not read from remote repository.', 'host_key'],
      ["remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found", 'not_found'],
      ["fatal: '/x/missing.git' does not appear to be a git repository", 'not_found'],
      ['ssh: Could not resolve hostname nope.invalid: Name or service not known', 'no_host'],
      ["fatal: unable to access 'https://nope.invalid/a.git/': Could not resolve host: nope.invalid", 'no_host'],
      ["fatal: Authentication failed for 'https://github.com/a/b.git/'", 'auth_failed'],
      ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'auth_failed'],
    ]
    for (const [text, kind] of cases) expect(classifyGitFailure(failing(text)).kind).toBe(kind as never)
  })

  test('a timeout is named and anything else keeps the last line without secrets', () => {
    expect(classifyGitFailure({ code: 124, out: '', timedOutAfterMs: 90_000 })).toEqual({ kind: 'timeout' })
    const other = classifyGitFailure(failing("warning: x\nfatal: unable to access 'https://bob:s3cret@host.example/a.git/': weird failure"))
    expect(other.kind).toBe('other')
    expect(other.detail).toBe("fatal: unable to access 'https://host.example/a.git/': weird failure")
    const token = classifyGitFailure(failing('fatal: bad header ghp_abcdefghijklmnopqrstuvwxyz0123456789 rejected'))
    expect(token.detail).not.toContain('ghp_abcdef')
    expect(classifyGitFailure(failing('')).detail).toBe('git gave no message')
    expect(classifyGitFailure(failing('x'.repeat(500))).detail?.length).toBeLessThanOrEqual(200)
  })
})

describe('an unreachable ssh source explains itself', () => {
  test('joining reports the missing key through a stubbed ssh and never prompts', async () => {
    const root = shortDir()
    const stub = sshStub('git@example.invalid: Permission denied (publickey).', root)
    const repo = new MemoryRepo({ dir: join(root, 'home', '.claude'), git: viaSsh(stub), machine: 'mac', netTimeoutMs: NET_MS })
    expect(await repo.join({ url: SSH_URL }, false, false)).toEqual({ state: 'unreachable', cause: { kind: 'no_ssh_key' } })
  })

  test('the service sends the os user and the kind to the Santral, and clears it once reachable states return', async () => {
    const root = shortDir()
    const stub = sshStub('Host key verification failed.', root)
    const sent: MemoryStatus[] = []
    const service = new MemoryService({
      userHome: root,
      machine: 'mac',
      hubUrl: 'wss://hub.example/agent',
      token: 't',
      git: viaSsh(stub),
      clock: new ManualClock(),
      netTimeoutMs: NET_MS,
      claudeAccounts: () => [],
      geminiConfigured: () => false,
      codexConfigured: () => false,
      send: (status) => sent.push(status),
      onError: (e) => {
        throw e
      },
    })
    service.apply({ ...MEMORY_DEFAULTS, source: { kind: 'git', url: SSH_URL }, rules: false })
    await service.settled()
    expect(service.status()).toMatchObject({ state: 'unreachable', access: false, unreachable: { kind: 'host_key', user: userInfo().username } })
    service.apply({ ...MEMORY_DEFAULTS, source: { kind: 'off' }, rules: false })
    expect(service.status().unreachable).toBeUndefined()
  })
})
