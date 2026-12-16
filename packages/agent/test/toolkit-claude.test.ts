import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rewriteJson } from '../src/toolkit/writers/json-file'
import { buildWriters } from '../src/toolkit/writers'
import { ClaudeWriter } from '../src/toolkit/writers/claude'
import { accountRoots } from './support/accounts'
import { cleanupDirs } from './support/sessions'
import { fakeClaude, json, put, REMOTE, STDIO, text, TOKEN, toolkitRoots } from './support/toolkit'

afterEach(cleanupDirs)

const DEFAULT = { id: 'default', isDefault: true } as const

const USER = {
  mcpServers: { mine: { type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer user-secret-value' } } },
  projects: { '/a': { allowedTools: [] } },
  numStartups: 4,
}

function setup(behavior: 'store' | 'fail' | 'inert' = 'store', original: unknown = USER) {
  const roots = toolkitRoots()
  const fake = fakeClaude(roots.home, behavior)
  const ctx = { ...roots.ctx, exec: fake.exec }
  const file = join(roots.home, '.claude.json')
  put(file, JSON.stringify(original, null, 2) + '\n')
  return { ...roots, ctx, fake, file, writer: new ClaudeWriter(ctx, DEFAULT, file, join(roots.home, '.claude')) }
}

describe('claude writer', () => {
  test('writes through claude mcp add-json with the user scope and no secret on the command line', async () => {
    const { writer, fake, manifest, file } = setup()
    const m = manifest()
    const results = await writer.apply([REMOTE, STDIO], m)
    expect(results.map((r) => r.state)).toEqual(['written', 'written'])
    const add = fake.calls.find((call) => call.cmd[6]?.includes('headersHelper'))
    expect(add?.cmd.slice(0, 6)).toEqual(['/fake/claude', 'mcp', 'add-json', '-s', 'user', 'dpb'])
    expect(fake.calls.flatMap((call) => call.cmd).join(' ')).not.toContain(TOKEN)
    const value = JSON.parse(add?.cmd[6] ?? '{}') as Record<string, string>
    expect(value.type).toBe('http')
    expect(value.url).toBe('https://hub.example/agent/mcp/dpb')
    expect(value.headersHelper).toBe("'/opt/bun/bin/bun' '/agent/bin/toolkit-header.ts'")
    expect((json(file).mcpServers as Record<string, unknown>).files).toEqual({
      type: 'stdio',
      command: '/opt/bun/bin/bun',
      args: ['/agent/bin/toolkit-exec.ts', 'files'],
    })
    expect(m.find(file, 'dpb')).toBeDefined()
  })

  test('the default account runs without CLAUDE_CONFIG_DIR and an account dir sets it', async () => {
    const roots = accountRoots([{ id: 'a1' }])
    const fake = fakeClaude(roots.home)
    const base = toolkitRoots()
    const ctx = { ...base.ctx, home: roots.home, scherffHome: roots.scherffHome, exec: fake.exec, env: { PATH: '/usr/bin', CLAUDE_CONFIG_DIR: '/leaked' } }
    const writers = buildWriters(ctx).filter((w): w is ClaudeWriter => w instanceof ClaudeWriter)
    expect(writers.map((w) => w.accountId)).toEqual(['default', 'a1'])
    const m = base.manifest()
    for (const writer of writers) await writer.apply([STDIO], m)
    expect(fake.calls[0]?.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(fake.calls.at(-1)?.env?.CLAUDE_CONFIG_DIR).toBe(join(roots.scherffHome, 'accounts', 'a1'))
    expect(text(join(roots.scherffHome, 'accounts', 'a1', '.claude.json'))).toContain('files')
  })

  test('user entries and unrelated keys are byte-identical after a run and a removal', async () => {
    const { writer, manifest, file } = setup()
    const original = text(file)
    const m = manifest()
    await writer.apply([REMOTE], m)
    expect((json(file).mcpServers as Record<string, unknown>).mine).toEqual(USER.mcpServers.mine)
    expect(json(file).numStartups).toBe(4)
    expect((await writer.remove('dpb', m)).state).toBe('written')
    expect(json(file)).toEqual(JSON.parse(original) as Record<string, unknown>)
  })

  test('an update removes the old entry first and then adds the new one', async () => {
    const { writer, fake, manifest } = setup()
    const m = manifest()
    await writer.apply([REMOTE], m)
    fake.calls.length = 0
    await writer.apply([{ ...REMOTE, url: 'https://hub.example/agent/mcp/dpb2' }], m)
    expect(fake.calls.map((call) => call.cmd[2])).toEqual(['remove', 'add-json'])
  })

  test('falls back to a JSON merge when the claude command fails', async () => {
    const { writer, file, manifest } = setup('fail')
    const results = await writer.apply([REMOTE], manifest())
    expect(results[0]?.state).toBe('written')
    expect((json(file).mcpServers as Record<string, Record<string, unknown>>).dpb?.headersHelper).toBeDefined()
    expect((json(file).mcpServers as Record<string, unknown>).mine).toEqual(USER.mcpServers.mine)
  })

  test('falls back when the command succeeds but stores nothing', async () => {
    const { writer, file, manifest } = setup('inert')
    expect((await writer.apply([STDIO], manifest()))[0]?.state).toBe('written')
    expect((json(file).mcpServers as Record<string, unknown>).files).toBeDefined()
  })

  test('removal falls back to the file when the command fails', async () => {
    const { writer, file, manifest } = setup('fail')
    const m = manifest()
    await writer.apply([STDIO], m)
    expect((await writer.remove('files', m)).state).toBe('written')
    expect((json(file).mcpServers as Record<string, unknown>).files).toBeUndefined()
  })

  test('an edited entry is changed, a same-name foreign entry is a clash, neither is touched', async () => {
    const { writer, fake, manifest, file } = setup('store', { mcpServers: { dpb: { type: 'http', url: 'https://foreign.example' } } })
    const m = manifest()
    const before = text(file)
    expect((await writer.apply([REMOTE], m))[0]?.state).toBe('clash')
    expect(text(file)).toBe(before)
    expect(fake.calls).toHaveLength(0)
    await writer.apply([STDIO], m)
    writeFileSync(file, text(file).replace('toolkit-exec.ts', 'my-own.ts'))
    const edited = text(file)
    expect((await writer.apply([STDIO], m))[0]?.state).toBe('changed')
    expect((await writer.remove('files', m)).state).toBe('changed')
    expect(text(file)).toBe(edited)
  })

  test('scan lists foreign entries without secret values', async () => {
    const { writer, manifest } = setup()
    const m = manifest()
    await writer.apply([REMOTE], m)
    const found = await writer.scan(m)
    expect(found).toEqual([
      { provider: 'claude', accountId: 'default', name: 'mine', kind: 'remote', url: 'https://x.example/mcp', headerNames: ['Authorization'] },
    ])
    expect(JSON.stringify(found)).not.toContain('user-secret-value')
  })

  test('a new config file is created with mode 600 by the fallback', async () => {
    const roots = toolkitRoots()
    const fake = fakeClaude(roots.home, 'fail')
    mkdirSync(join(roots.home, '.claude'))
    const file = join(roots.home, '.claude.json')
    const writer = new ClaudeWriter({ ...roots.ctx, exec: fake.exec }, DEFAULT, file, join(roots.home, '.claude'))
    await writer.apply([STDIO], roots.manifest())
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  test('the fallback aborts when the file changes while it is being written', () => {
    const roots = toolkitRoots()
    const file = join(roots.home, '.claude.json')
    put(file, '{"a":1}\n')
    const change = () => {
      rewriteJson(file, () => {
        writeFileSync(file, '{"a":2}\n')
      })
    }
    expect(change).toThrow('changed while')
    expect(text(file)).toBe('{"a":2}\n')
  })
})

describe('claude restore of a foreign entry', () => {
  test('puts the entry back in its place by writing the file, never through the CLI', async () => {
    const secret = { type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer user-secret-value' }, env: { KEY: 'user-key-value' } }
    const { writer, fake, file } = setup('store', {
      mcpServers: { first: { type: 'stdio', command: 'a' }, mine: secret, last: { type: 'stdio', command: 'b' } },
    })
    const restore = await writer.removeForeign('mine')
    expect(Object.keys(json(file).mcpServers as object)).toEqual(['first', 'last'])
    const before = fake.calls.length
    await restore()
    expect(fake.calls.length).toBe(before)
    expect(fake.calls.flatMap((call) => call.cmd).join(' ')).not.toContain('user-secret-value')
    expect(fake.calls.flatMap((call) => call.cmd).join(' ')).not.toContain('user-key-value')
    const servers = json(file).mcpServers as Record<string, unknown>
    expect(Object.keys(servers)).toEqual(['first', 'mine', 'last'])
    expect(servers.mine).toEqual(secret)
  })
})

describe('claude header helper command', () => {
  test('carries a custom scherff directory', async () => {
    const roots = toolkitRoots({ env: { SCHERFF_DIR: "/tmp/it's" } })
    const fake = fakeClaude(roots.home)
    const file = join(roots.home, '.claude.json')
    const writer = new ClaudeWriter({ ...roots.ctx, exec: fake.exec }, DEFAULT, file, join(roots.home, '.claude'))
    await writer.apply([REMOTE], roots.manifest())
    const helper = (json(file).mcpServers as Record<string, Record<string, string>>).dpb?.headersHelper
    expect(helper).toBe("SCHERFF_DIR='/tmp/it'\\''s' '/opt/bun/bin/bun' '/agent/bin/toolkit-header.ts'")
  })
})
