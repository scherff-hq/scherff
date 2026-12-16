import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WsServer, createHubRepo } from '../../src/index'
import { serveMemoryGit } from '../../src/memory/git-http'
import type { HubRepo } from '../../src/index'

process.env.GIT_CONFIG_GLOBAL = '/dev/null'
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_AUTHOR_NAME = 'Test'
process.env.GIT_AUTHOR_EMAIL = 't@example.com'
process.env.GIT_COMMITTER_NAME = 'Test'
process.env.GIT_COMMITTER_EMAIL = 't@example.com'

const header = 'http.extraHeader=Authorization: Bearer good'
const auth = { headers: { authorization: 'Bearer good' } }

async function git(cwd: string, ...args: string[]): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(
    ['git', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args],
    { cwd, stdout: 'pipe', stderr: 'pipe' },
  )
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, out: out + err }
}

async function ok(cwd: string, ...args: string[]): Promise<void> {
  const r = await git(cwd, ...args)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.out}`)
}

describe('hub memory repository', () => {
  let home: string
  let work: string
  let repo: HubRepo
  let server: WsServer
  let base: string
  let url: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'hubrepo-'))
    work = mkdtempSync(join(tmpdir(), 'hubwork-'))
    repo = createHubRepo(home)
    server = new WsServer({
      port: 0,
      authenticate: (t) => Promise.resolve(t === 'good' ? { id: 'mac', name: 'Mac' } : undefined),
      onConnection: () => undefined,
      http: (req, rest, machine) => serveMemoryGit(req, rest, machine.id, repo),
    })
    const port = server.start()
    base = `http://127.0.0.1:${String(port)}`
    url = `${base}/agent/memory.git`
  })

  afterEach(() => {
    server.stop()
  })

  async function clone(name: string): Promise<string> {
    const dir = join(work, name)
    await ok(work, '-c', header, 'clone', '-q', url, dir)
    await ok(dir, 'config', 'http.extraHeader', 'Authorization: Bearer good')
    return dir
  }

  test('a machine clones, pushes and clones again through the hub with its token', async () => {
    await repo.ensure()
    const first = await clone('first')
    writeFileSync(join(first, 'a.md'), 'one\n')
    await ok(first, 'add', 'a.md')
    await ok(first, 'commit', '-q', '-m', 'first')
    await ok(first, 'push', '-q', 'origin', 'HEAD:main')
    const second = await clone('second')
    expect(readFileSync(join(second, 'a.md'), 'utf8')).toBe('one\n')
  })

  test('a fresh hub repository points HEAD at main even when git defaults to master', async () => {
    const config = join(work, 'gitconfig')
    writeFileSync(config, '[init]\n\tdefaultBranch = master\n')
    const previous = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = config
    try {
      await repo.ensure()
    } finally {
      if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = previous
    }
    expect(readFileSync(join(repo.dir, 'HEAD'), 'utf8').trim()).toBe('ref: refs/heads/main')
  })

  test('a forced push and a branch delete are refused', async () => {
    await repo.ensure()
    const first = await clone('first')
    writeFileSync(join(first, 'a.md'), 'one\n')
    await ok(first, 'add', 'a.md')
    await ok(first, 'commit', '-q', '-m', 'first')
    await ok(first, 'push', '-q', 'origin', 'HEAD:main')
    writeFileSync(join(first, 'a.md'), 'two\n')
    await ok(first, 'commit', '-q', '-a', '--amend', '-m', 'rewritten')
    expect((await git(first, 'push', '-q', '--force', 'origin', 'HEAD:main')).code).not.toBe(0)
    expect((await git(first, 'push', '-q', 'origin', ':main')).code).not.toBe(0)
    const second = await clone('second')
    expect(readFileSync(join(second, 'a.md'), 'utf8')).toBe('one\n')
  })

  test('an existing repo gets the push rules when ensure runs again', async () => {
    await repo.ensure()
    await ok(repo.dir, 'config', '--unset', 'receive.denyNonFastForwards')
    await repo.ensure()
    expect((await git(repo.dir, 'config', 'receive.denyNonFastForwards')).out.trim()).toBe('true')
  })

  test('without a valid token the repo answers 401 and git fails', async () => {
    await repo.ensure()
    const res = await fetch(`${base}/agent/memory.git/info/refs?service=git-upload-pack`)
    expect(res.status).toBe(401)
    const r = await git(work, 'clone', '-q', url, join(work, 'nope'))
    expect(r.code).not.toBe(0)
  })

  test('a read-only repo still clones but refuses a push', async () => {
    await repo.ensure()
    const first = await clone('first')
    writeFileSync(join(first, 'a.md'), 'one\n')
    await ok(first, 'add', 'a.md')
    await ok(first, 'commit', '-q', '-m', 'first')
    await ok(first, 'push', '-q', 'origin', 'HEAD:main')
    repo.setReadOnly(true)
    const second = await clone('second')
    expect(readFileSync(join(second, 'a.md'), 'utf8')).toBe('one\n')
    writeFileSync(join(second, 'b.md'), 'two\n')
    await ok(second, 'add', 'b.md')
    await ok(second, 'commit', '-q', '-m', 'second')
    expect((await git(second, 'push', '-q', 'origin', 'HEAD:main')).code).not.toBe(0)
    const res = await fetch(`${base}/agent/memory.git/info/refs?service=git-receive-pack`, auth)
    expect(res.status).toBe(403)
  })

  test('other paths under the agent path are not found and the repo is not served before ensure', async () => {
    expect((await fetch(`${base}/agent/other.git/info/refs`, auth)).status).toBe(404)
    expect((await fetch(`${base}/agent/memory.git/info/refs?service=git-upload-pack`, auth)).status).toBe(404)
  })

  test('moving the repo aside renames it and keeps every file', async () => {
    await repo.ensure()
    const moved = repo.moveAside(new Date(Date.UTC(2026, 11, 14, 3, 4, 5)))
    expect(moved).toBe(join(repo.root, 'memory.git.removed-20261214-030405'))
    expect(existsSync(join(moved, 'HEAD'))).toBe(true)
    expect(repo.exists()).toBe(false)
  })

  test('ensure leaves an existing repository alone', async () => {
    await repo.ensure()
    const first = await clone('first')
    writeFileSync(join(first, 'a.md'), 'one\n')
    await ok(first, 'add', 'a.md')
    await ok(first, 'commit', '-q', '-m', 'first')
    await ok(first, 'push', '-q', 'origin', 'HEAD:main')
    await repo.ensure()
    const second = await clone('second')
    expect(readFileSync(join(second, 'a.md'), 'utf8')).toBe('one\n')
  })

  test('git is reported missing when the binary is not found', () => {
    expect(createHubRepo(home, () => null).gitAvailable).toBe(false)
    expect(repo.gitAvailable).toBe(true)
  })
})
