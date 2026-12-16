import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { rewriteJson } from '../src/toolkit/writers/json-file'
import { antigravityWriter } from '../src/toolkit/writers/antigravity'
import { geminiCliWriter } from '../src/toolkit/writers/gemini-cli'
import { cleanupDirs } from './support/sessions'
import { json, put, REMOTE, STDIO, text, TOKEN, toolkitRoots } from './support/toolkit'

afterEach(cleanupDirs)

const USER_ENTRY = { command: 'uvx', args: ['thing'], env: { KEY: 'user-secret-value' } }
const USER_REMOTE = { url: 'https://other.example/mcp', headers: { Authorization: 'Bearer user-secret-value', 'X-Team': 'blue' } }

const cases = [
  { label: 'antigravity', make: antigravityWriter, file: (home: string) => join(home, '.gemini', 'config', 'mcp_config.json'), urlKey: 'serverUrl' },
  { label: 'gemini-cli', make: geminiCliWriter, file: (home: string) => join(home, '.gemini', 'settings.json'), urlKey: 'httpUrl' },
]

describe.each(cases)('$label writer', ({ make, file, urlKey }) => {
  function setup(original?: string) {
    const roots = toolkitRoots()
    put(join(roots.home, '.gemini', 'keep'), '')
    const target = file(roots.home)
    if (original !== undefined) put(target, original, 0o640)
    return { ...roots, target, writer: make(roots.ctx, 'default', roots.home) }
  }

  const fixture = JSON.stringify({ theme: 'dark', mcpServers: { local: USER_ENTRY, remote: USER_REMOTE }, tools: { allowed: ['a'] } }, null, 4) + '\n'

  test('is unavailable without a .gemini directory', () => {
    const roots = toolkitRoots()
    expect(make(roots.ctx, 'default', roots.home).available()).toBe(false)
  })

  test('creates a new file with mode 600 and writes remote and stdio entries', async () => {
    const { writer, target, manifest } = setup()
    const m = manifest()
    const results = await writer.apply([REMOTE, STDIO], m)
    expect(results.map((r) => r.state)).toEqual(['written', 'written'])
    expect(statSync(target).mode & 0o777).toBe(0o600)
    const servers = json(target).mcpServers as Record<string, Record<string, unknown>>
    expect(servers.dpb).toEqual({ [urlKey]: 'https://hub.example/agent/mcp/dpb', headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(servers.files).toEqual({ command: '/opt/bun/bin/bun', args: ['/agent/bin/toolkit-exec.ts', 'files'] })
    expect(m.find(target, 'dpb')).toBeDefined()
  })

  test('leaves user entries, other keys and indentation untouched and tightens the file to mode 600 once it holds the token', async () => {
    const { writer, target, manifest } = setup(fixture)
    const m = manifest()
    await writer.apply([REMOTE], m)
    const after = json(target)
    expect(after.theme).toBe('dark')
    expect(after.tools).toEqual({ allowed: ['a'] })
    expect(JSON.stringify((after.mcpServers as Record<string, unknown>).local)).toBe(JSON.stringify(USER_ENTRY))
    expect(text(target)).toContain('\n    "theme"')
    expect(statSync(target).mode & 0o777).toBe(0o600)
    expect((await writer.remove('dpb', m)).state).toBe('written')
    expect(text(target)).toBe(fixture)
  })

  test('keeps the file mode when no token is written into it', async () => {
    const { writer, target, manifest } = setup(fixture)
    await writer.apply([STDIO], manifest())
    expect(statSync(target).mode & 0o777).toBe(0o640)
  })

  test('a second identical run does not touch the file', async () => {
    const { writer, target, manifest } = setup(fixture)
    const m = manifest()
    await writer.apply([REMOTE], m)
    const first = text(target)
    const stamp = statSync(target).mtimeMs
    await Bun.sleep(15)
    expect((await writer.apply([REMOTE], m))[0]?.state).toBe('written')
    expect(text(target)).toBe(first)
    expect(statSync(target).mtimeMs).toBe(stamp)
  })

  test('an intact entry is updated when the desired url changes', async () => {
    const { writer, target, manifest } = setup()
    const m = manifest()
    await writer.apply([REMOTE], m)
    await writer.apply([{ ...REMOTE, url: 'https://hub.example/agent/mcp/dpb2' }], m)
    expect((json(target).mcpServers as Record<string, Record<string, unknown>>).dpb?.[urlKey]).toBe('https://hub.example/agent/mcp/dpb2')
  })

  test('an entry the user edited is reported changed and never rewritten or removed', async () => {
    const { writer, target, manifest } = setup()
    const m = manifest()
    await writer.apply([REMOTE], m)
    const edited = text(target).replace('hub.example', 'mine.example')
    writeFileSync(target, edited)
    const results = await writer.apply([{ ...REMOTE, url: 'https://hub.example/new' }], m)
    expect(results[0]?.state).toBe('changed')
    expect((await writer.remove('dpb', m)).state).toBe('changed')
    expect(text(target)).toBe(edited)
  })

  test('a same-name entry that Scherff never wrote is a clash and stays byte-identical', async () => {
    const original = JSON.stringify({ mcpServers: { dpb: USER_REMOTE } }, null, 2) + '\n'
    const { writer, target, manifest } = setup(original)
    const m = manifest()
    expect((await writer.apply([REMOTE], m))[0]?.state).toBe('clash')
    expect(text(target)).toBe(original)
    expect(m.find(target, 'dpb')).toBeUndefined()
    expect((await writer.remove('dpb', m)).state).toBe('missing')
    expect(text(target)).toBe(original)
  })

  test('an entry deleted by the user is reported missing and not recreated', async () => {
    const { writer, target, manifest } = setup()
    const m = manifest()
    await writer.apply([REMOTE], m)
    writeFileSync(target, '{"mcpServers":{}}')
    expect((await writer.apply([REMOTE], m))[0]?.state).toBe('missing')
    expect(text(target)).toBe('{"mcpServers":{}}')
    expect((await writer.remove('dpb', m)).state).toBe('missing')
    expect(m.find(target, 'dpb')).toBeUndefined()
  })

  test('dropped entries are removed from the file and the manifest', async () => {
    const { writer, target, manifest } = setup(fixture)
    const m = manifest()
    await writer.apply([REMOTE, STDIO], m)
    expect((await writer.remove('files', m)).state).toBe('written')
    const servers = json(target).mcpServers as Record<string, unknown>
    expect(Object.keys(servers).sort()).toEqual(['dpb', 'local', 'remote'])
    expect(m.find(target, 'files')).toBeUndefined()
  })

  test('scan lists only foreign entries and never a secret value', async () => {
    const { writer, manifest } = setup(fixture)
    const m = manifest()
    await writer.apply([REMOTE], m)
    const found = await writer.scan(m)
    expect(found.map((entry) => entry.name).sort()).toEqual(['local', 'remote'])
    expect(found.find((entry) => entry.name === 'remote')).toEqual({
      provider: writer.provider,
      accountId: 'default',
      name: 'remote',
      kind: 'remote',
      url: 'https://other.example/mcp',
      headerNames: ['Authorization', 'X-Team'],
    })
    expect(found.find((entry) => entry.name === 'local')?.kind).toBe('stdio')
    const dump = JSON.stringify(found)
    expect(dump).not.toContain('user-secret-value')
    expect(dump).not.toContain(TOKEN)
  })

  test('a remote entry without a machine token is an error and writes nothing', async () => {
    const roots = toolkitRoots({ token: undefined })
    put(join(roots.home, '.gemini', 'keep'), '')
    const writer = make(roots.ctx, 'default', roots.home)
    const results = await writer.apply([REMOTE, STDIO], roots.manifest())
    expect(results.map((r) => r.state)).toEqual(['error', 'written'])
  })

  test('an unparsable file is an error for every entry and stays untouched', async () => {
    const { writer, target, manifest } = setup('{ not json')
    const results = await writer.apply([REMOTE], manifest())
    expect(results[0]?.state).toBe('error')
    expect(text(target)).toBe('{ not json')
  })

  test('files created by the writer are 600 even when the directory is new', async () => {
    const { writer, target, manifest } = setup()
    if (existsSync(target)) rmSync(target)
    await writer.apply([STDIO], manifest())
    expect(statSync(target).mode & 0o777).toBe(0o600)
  })

  test('a symlinked config file stays a symlink and the real file receives the write', async () => {
    const { writer, target, manifest, home } = setup()
    const real = join(home, 'dotfiles', 'real.json')
    put(real, fixture, 0o640)
    mkdirSync(dirname(target), { recursive: true })
    rmSync(target, { force: true })
    symlinkSync(real, target)
    const results = await writer.apply([REMOTE], manifest())
    expect(results[0]?.state).toBe('written')
    expect(lstatSync(target).isSymbolicLink()).toBe(true)
    expect(readlinkSync(target)).toBe(real)
    expect((json(real).mcpServers as Record<string, unknown>).dpb).toBeDefined()
    expect((json(real).mcpServers as Record<string, unknown>).local).toEqual(USER_ENTRY)
  })

  test('a secret write is 600 from the moment the file is replaced, a plain write keeps the mode', () => {
    const roots = toolkitRoots()
    const secretFile = join(roots.home, 'a.json')
    put(secretFile, '{}\n', 0o644)
    rewriteJson(
      secretFile,
      (servers) => {
        servers.x = { token: 'y' }
      },
      true,
    )
    expect(statSync(secretFile).mode & 0o777).toBe(0o600)
    const plainFile = join(roots.home, 'b.json')
    put(plainFile, '{}\n', 0o644)
    rewriteJson(plainFile, (servers) => {
      servers.x = {}
    })
    expect(statSync(plainFile).mode & 0o777).toBe(0o644)
  })
})
