import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentFailure, RemoteCache, agentErrorOf, gitFailed, runGit } from '../src/index'
import { git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterEach(cleanupDirs)

const REAL_GIT = Bun.which('git') ?? 'git'
const NO_USER_CONFIG = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const BATCH = 'ssh=ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=2'

function stubGit(body: string): Record<string, string> {
  const dir = shortDir()
  mkdirSync(join(dir, 'bin'))
  const path = join(dir, 'bin', 'git')
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return { PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}` }
}

async function withoutSshEnv(run: () => Promise<void>): Promise<void> {
  const saved = { cmd: process.env.GIT_SSH_COMMAND, ssh: process.env.GIT_SSH }
  delete process.env.GIT_SSH_COMMAND
  delete process.env.GIT_SSH
  try {
    await run()
  } finally {
    if (saved.cmd === undefined) delete process.env.GIT_SSH_COMMAND
    else process.env.GIT_SSH_COMMAND = saved.cmd
    if (saved.ssh === undefined) delete process.env.GIT_SSH
    else process.env.GIT_SSH = saved.ssh
  }
}

async function ssh(cwd: string, args: string[], env: Record<string, string>): Promise<string> {
  return (await runGit(cwd, args, env)).out.trim()
}

describe('git deadlines', () => {
  test('a hung git is killed at the deadline even when a child keeps its output open', async () => {
    const env = stubGit('if [ "$1" = config ]; then exit 1; fi\nsleep 30')
    const started = Date.now()
    const r = await runGit(tmpdir(), ['fetch', 'origin'], env, 300)
    expect(Date.now() - started).toBeLessThan(5000)
    expect(r.code).not.toBe(0)
    expect(r.timedOutAfterMs).toBe(300)
  })

  test('the hung git process is really killed, not only abandoned', async () => {
    const pidFile = join(shortDir(), 'pid')
    const env = stubGit(`if [ "$1" = config ]; then exit 1; fi\necho $$ > ${pidFile}\nsleep 30`)
    const r = await runGit(tmpdir(), ['fetch', 'origin'], env, 4000)
    expect(r.timedOutAfterMs).toBe(4000)
    const pid = Number(readFileSync(pidFile, 'utf8').trim())
    expect(pid).toBeGreaterThan(1)
    const giveUp = Date.now() + 15_000
    let alive = true
    while (alive && Date.now() < giveUp) {
      try {
        process.kill(pid, 0)
        await Bun.sleep(25)
      } catch {
        alive = false
      }
    }
    expect(alive).toBe(false)
  })

  test('a finished git reports no timeout and its output', async () => {
    const dir = shortDir()
    await git(dir, 'init', '-q')
    const ok = await runGit(dir, ['rev-parse', '--is-inside-work-tree'], {}, 5000)
    expect(ok).toEqual({ code: 0, out: 'true\n' })
    const bad = await runGit(dir, ['rev-parse', '--verify', 'nope'], {}, 5000)
    expect(bad.code).not.toBe(0)
    expect(bad.timedOutAfterMs).toBeUndefined()
  })

  test('a timed out result becomes a git_timeout failure with the seconds, anything else git_failed with the raw output', () => {
    const timeout = gitFailed({ code: 124, out: '', timedOutAfterMs: 90_000 }, 'fetch')
    expect(timeout).toBeInstanceOf(AgentFailure)
    expect(agentErrorOf(timeout)).toEqual({ code: 'git_timeout', params: { command: 'fetch', seconds: 90 } })
    const plain = gitFailed({ code: 128, out: 'fatal: nope' }, 'status')
    expect(agentErrorOf(plain)).toEqual({ code: 'git_failed', params: { command: 'status' }, detail: 'fatal: nope' })
    const fetch = gitFailed({ code: 128, out: 'no route' }, 'fetch', 'handoff_fetch_failed')
    expect(agentErrorOf(fetch)).toEqual({ code: 'handoff_fetch_failed', params: { command: 'fetch' }, detail: 'no route' })
    const slowFetch = gitFailed({ code: 124, out: '', timedOutAfterMs: 1500 }, 'fetch', 'handoff_fetch_failed')
    expect(agentErrorOf(slowFetch).code).toBe('git_timeout')
  })

  test('unknown errors become internal with the error text', () => {
    expect(agentErrorOf(new Error('boom'))).toEqual({ code: 'internal', detail: 'Error: boom' })
    expect(agentErrorOf('x')).toEqual({ code: 'internal', detail: 'x' })
  })
})

describe('batch ssh', () => {
  test('network commands get a batch ssh command unless one is set, local commands do not', async () => {
    await withoutSshEnv(async () => {
      const env = { ...stubGit(`if [ "$1" = config ]; then exec ${REAL_GIT} "$@"; fi\necho "ssh=$GIT_SSH_COMMAND"`), ...NO_USER_CONFIG }
      for (const cmd of ['fetch', 'push', 'clone', 'pull', 'ls-remote']) expect(await ssh(tmpdir(), [cmd], env)).toBe(BATCH)
      expect(await ssh(tmpdir(), ['status'], env)).toBe('ssh=')
      expect(await ssh(tmpdir(), ['fetch'], { ...env, GIT_SSH_COMMAND: 'ssh -i mine' })).toBe('ssh=ssh -i mine')
      process.env.GIT_SSH_COMMAND = 'ssh -i env'
      expect(await ssh(tmpdir(), ['push'], env)).toBe('ssh=ssh -i env')
    })
  })

  test('network commands never prompt on a terminal', async () => {
    const env = { ...stubGit('echo "prompt=$GIT_TERMINAL_PROMPT"'), ...NO_USER_CONFIG }
    for (const cmd of ['fetch', 'push', 'clone', 'pull', 'ls-remote']) expect(await ssh(tmpdir(), [cmd], env)).toBe('prompt=0')
  })

  test('the batch ssh command is not injected when GIT_SSH or core.sshCommand is set, and the config is read once per cwd', async () => {
    await withoutSshEnv(async () => {
      const log = join(shortDir(), 'log')
      writeFileSync(log, '')
      const env = { ...stubGit(`if [ "$1" = config ]; then echo "$PWD" >> ${log}; exec ${REAL_GIT} "$@"; fi\necho "ssh=$GIT_SSH_COMMAND"`), ...NO_USER_CONFIG }
      const plain = shortDir()
      await git(plain, 'init', '-q')
      const own = shortDir()
      await git(own, 'init', '-q')
      await git(own, 'config', 'core.sshCommand', 'ssh -i repo-key')
      expect(await ssh(plain, ['fetch'], env)).toBe(BATCH)
      expect(await ssh(plain, ['push'], env)).toBe(BATCH)
      expect(await ssh(own, ['fetch'], env)).toBe('ssh=')
      expect(await ssh(own, ['push'], env)).toBe('ssh=')
      expect(await ssh(plain, ['fetch'], { ...env, GIT_SSH: '/usr/bin/ssh' })).toBe('ssh=')
      process.env.GIT_SSH = '/usr/bin/ssh'
      expect(await ssh(plain, ['fetch'], env)).toBe('ssh=')
      expect(readFileSync(log, 'utf8').split('\n').filter(Boolean)).toHaveLength(2)
    })
  })

  test('a failed core.sshCommand lookup is not cached', async () => {
    await withoutSshEnv(async () => {
      const env = { ...stubGit(`if [ "$1" = config ]; then exec ${REAL_GIT} "$@"; fi\necho "ssh=$GIT_SSH_COMMAND"`), ...NO_USER_CONFIG }
      const later = join(mkdtempSync(join(shortDir(), 'later-')), 'repo')
      let failed = false
      try {
        await runGit(later, ['fetch'], env)
      } catch {
        failed = true
      }
      expect(failed).toBe(true)
      mkdirSync(later)
      await git(later, 'init', '-q')
      await git(later, 'config', 'core.sshCommand', 'ssh -i repo-key')
      expect(await ssh(later, ['fetch'], env)).toBe('ssh=')
    })
  })
})

describe('RemoteCache', () => {
  test('a lookup during an in-flight get waits for the same resolve', async () => {
    let calls = 0
    const resolved: string[] = []
    const cache = new RemoteCache(
      async () => {
        calls += 1
        await Bun.sleep(20)
        return { code: 0, out: 'https://x/r\n' }
      },
      (cwd) => resolved.push(cwd),
    )
    expect(cache.get('/w')).toBeUndefined()
    expect(await cache.lookup('/w')).toBe('https://x/r')
    expect(calls).toBe(1)
    expect(cache.get('/w')).toBe('https://x/r')
    expect(resolved).toEqual(['/w'])
  })

  test('no origin leaves the value empty and is not retried', async () => {
    let calls = 0
    const cache = new RemoteCache(
      () => {
        calls += 1
        return Promise.resolve({ code: 1, out: '' })
      },
      () => undefined,
    )
    expect(await cache.lookup('/w')).toBeUndefined()
    expect(await cache.lookup('/w')).toBeUndefined()
    expect(calls).toBe(1)
  })
})
