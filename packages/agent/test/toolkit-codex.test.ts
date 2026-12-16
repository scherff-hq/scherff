import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, lstatSync, mkdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CodexWriter } from '../src/toolkit/writers/codex'
import { cleanupDirs } from './support/sessions'
import { put, REMOTE, STDIO, text, TOKEN, toolkitRoots } from './support/toolkit'

afterEach(cleanupDirs)

const USER_TOML = `model = "gpt-5"

# my notes
[mcp_servers.mine]
command = "uvx"
args = ["thing"]
env = { KEY = "user-secret-value" }

[mcp_servers.web]
url = "https://other.example/mcp"
http_headers = { Authorization = "Bearer user-secret-value", "X-Team" = "blue" }

[profiles.fast]
model = "mini"
`

function setup(original?: string, mode = 0o640) {
  const roots = toolkitRoots()
  const dir = join(roots.home, '.codex')
  mkdirSync(dir)
  const file = join(dir, 'config.toml')
  if (original !== undefined) put(file, original, mode)
  return { ...roots, file, writer: new CodexWriter(roots.ctx, dir) }
}

describe('codex writer', () => {
  test('is unavailable when ~/.codex does not exist', () => {
    const roots = toolkitRoots()
    expect(new CodexWriter(roots.ctx, join(roots.home, '.codex')).available()).toBe(false)
  })

  test('creates the file with mode 600 and a marked block', async () => {
    const { writer, file, manifest } = setup()
    const results = await writer.apply([REMOTE, STDIO], manifest())
    expect(results.map((r) => r.state)).toEqual(['written', 'written'])
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const raw = text(file)
    expect(raw.startsWith('# scherff-toolkit begin\n')).toBe(true)
    expect(raw.trimEnd().endsWith('# scherff-toolkit end')).toBe(true)
    const parsed = Bun.TOML.parse(raw) as { mcp_servers: Record<string, unknown> }
    expect(parsed.mcp_servers.dpb).toEqual({ url: 'https://hub.example/agent/mcp/dpb', http_headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(parsed.mcp_servers.files).toEqual({ command: '/opt/bun/bin/bun', args: ['/agent/bin/toolkit-exec.ts', 'files'] })
  })

  test('keeps the file mode when no token is written into it', async () => {
    const { writer, file, manifest } = setup(USER_TOML)
    await writer.apply([STDIO], manifest())
    expect(statSync(file).mode & 0o777).toBe(0o640)
  })

  test('user content outside the block is byte-identical, the mode becomes 600 with the token, and removal restores the file', async () => {
    const { writer, file, manifest } = setup(USER_TOML)
    const m = manifest()
    await writer.apply([REMOTE, STDIO], m)
    const raw = text(file)
    expect(raw.startsWith(USER_TOML)).toBe(true)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect((await writer.remove('dpb', m)).state).toBe('written')
    expect((await writer.remove('files', m)).state).toBe('written')
    expect(text(file).trimEnd()).toBe(USER_TOML.trimEnd())
    expect(text(file)).not.toContain('scherff-toolkit')
    expect(m.forFile(file)).toEqual([])
  })

  test('a second identical run leaves the file as it is', async () => {
    const { writer, file, manifest } = setup(USER_TOML)
    const m = manifest()
    await writer.apply([REMOTE], m)
    const first = text(file)
    expect((await writer.apply([REMOTE], m))[0]?.state).toBe('written')
    expect(text(file)).toBe(first)
  })

  test('a user table with the same name outside the block is a clash and nothing is written', async () => {
    const original = `[mcp_servers.dpb]\nurl = "https://mine.example/mcp"\n`
    const { writer, file, manifest } = setup(original)
    const m = manifest()
    const results = await writer.apply([REMOTE, STDIO], m)
    expect(results.map((r) => r.state)).toEqual(['clash', 'written'])
    const raw = text(file)
    expect(raw.startsWith(original)).toBe(true)
    expect((Bun.TOML.parse(raw) as { mcp_servers: Record<string, { url?: string }> }).mcp_servers.dpb?.url).toBe('https://mine.example/mcp')
    expect(m.find(file, 'dpb')).toBeUndefined()
    expect((await writer.remove('dpb', m)).state).toBe('missing')
  })

  test('an entry edited inside the block is reported changed and kept verbatim', async () => {
    const { writer, file, manifest } = setup()
    const m = manifest()
    await writer.apply([REMOTE, STDIO], m)
    const edited = text(file).replace('hub.example', 'mine.example')
    writeFileSync(file, edited)
    const results = await writer.apply([{ ...REMOTE, url: 'https://hub.example/new' }, STDIO], m)
    expect(results.map((r) => r.state)).toEqual(['changed', 'written'])
    const raw = text(file)
    expect(raw).toContain('https://mine.example/agent/mcp/dpb')
    expect((await writer.remove('dpb', m)).state).toBe('changed')
    expect(text(file)).toContain('https://mine.example/agent/mcp/dpb')
  })

  test('an entry deleted from the block is reported missing and not recreated', async () => {
    const { writer, file, manifest } = setup()
    const m = manifest()
    await writer.apply([REMOTE, STDIO], m)
    writeFileSync(file, text(file).replace(/\[mcp_servers\.dpb\][\s\S]*?(?=\n\[mcp_servers\.files\])/, ''))
    const results = await writer.apply([REMOTE, STDIO], m)
    expect(results.map((r) => r.state)).toEqual(['missing', 'written'])
    expect(text(file)).not.toContain('hub.example')
  })

  test('an updated desired entry replaces only its own chunk', async () => {
    const { writer, file, manifest } = setup(USER_TOML)
    const m = manifest()
    await writer.apply([REMOTE, STDIO], m)
    await writer.apply([{ ...REMOTE, url: 'https://hub.example/agent/mcp/dpb2' }, STDIO], m)
    const raw = text(file)
    expect(raw).toContain('dpb2')
    expect(raw.startsWith(USER_TOML)).toBe(true)
    expect(raw.match(/\[mcp_servers\.files\]/g)).toHaveLength(1)
  })

  test('quoted names are written as quoted keys', async () => {
    const { writer, file, manifest } = setup()
    await writer.apply([{ ...REMOTE, name: 'my server' }], manifest())
    expect(text(file)).toContain('[mcp_servers."my server"]')
    expect(Object.keys((Bun.TOML.parse(text(file)) as { mcp_servers: object }).mcp_servers)).toEqual(['my server'])
  })

  test('scan reports user tables without secret values and skips Scherff entries', async () => {
    const { writer, manifest } = setup(USER_TOML)
    const m = manifest()
    await writer.apply([REMOTE], m)
    const found = await writer.scan(m)
    expect(found.map((e) => e.name)).toEqual(['mine', 'web'])
    expect(found[1]).toEqual({
      provider: 'codex',
      accountId: 'default',
      name: 'web',
      kind: 'remote',
      url: 'https://other.example/mcp',
      headerNames: ['Authorization', 'X-Team'],
    })
    const dump = JSON.stringify(found)
    expect(dump).not.toContain('user-secret-value')
    expect(dump).not.toContain(TOKEN)
  })

  test('an unterminated block and an invalid file are errors and nothing is written', async () => {
    const broken = '# scherff-toolkit begin\n[mcp_servers.x]\ncommand = "a"\n'
    const one = setup(broken)
    expect((await one.writer.apply([STDIO], one.manifest()))[0]?.state).toBe('error')
    expect(text(one.file)).toBe(broken)
    const two = setup('this is = = not toml')
    expect((await two.writer.apply([STDIO], two.manifest()))[0]?.state).toBe('error')
    expect(text(two.file)).toBe('this is = = not toml')
  })

  test('a write that would not parse back is rejected', async () => {
    const { writer, file, manifest } = setup('[mcp_servers.files]\ncommand = "mine"\n')
    chmodSync(file, 0o600)
    const results = await writer.apply([{ ...STDIO, name: 'files' }], manifest())
    expect(results[0]?.state).toBe('clash')
    expect(text(file)).toBe('[mcp_servers.files]\ncommand = "mine"\n')
  })

  test('a symlinked config.toml stays a symlink and the real file receives the write', async () => {
    const { writer, file, manifest, home } = setup(USER_TOML)
    const real = join(home, 'dotfiles', 'codex.toml')
    put(real, USER_TOML, 0o640)
    rmSync(file)
    symlinkSync(real, file)
    expect((await writer.apply([STDIO], manifest()))[0]?.state).toBe('written')
    expect(lstatSync(file).isSymbolicLink()).toBe(true)
    expect(readlinkSync(file)).toBe(real)
    expect(text(real)).toContain('[mcp_servers.files]')
  })

  test('the function returned by removeForeign puts the original table back', async () => {
    const { writer, file } = setup(USER_TOML)
    const restore = await writer.removeForeign('web')
    expect(text(file)).not.toContain('other.example')
    await restore()
    expect(text(file)).toBe(USER_TOML)
  })

  test('a restore that finds the file changed since the removal fails instead of skipping', async () => {
    const { writer, file } = setup(USER_TOML)
    const restore = await writer.removeForeign('web')
    const edited = text(file) + '\n# edited meanwhile\n'
    writeFileSync(file, edited)
    expect(
      await restore().then(
        () => 'restored',
        (e: unknown) => (e instanceof Error ? e.message : ''),
      ),
    ).toContain('changed after web was taken out')
    expect(text(file)).toBe(edited)
  })
})
