import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolkitEntry, ToolkitSettings } from '@scherff/protocol'
import { AgentFailure } from '../src/util/failure'
import { credentialPath, stdioEnvPath } from '../src/toolkit/paths'
import { rejection } from './support/exec'
import { cleanupDirs } from './support/sessions'
import { json, put, serviceRig, text, TOKEN } from './support/toolkit'

afterEach(cleanupDirs)

async function failureDetail(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (e) {
    return e instanceof AgentFailure ? (e.detail ?? e.message) : String(e)
  }
  return ''
}

const BASE = 'https://hub.example/agent/mcp'

const DPB: ToolkitEntry = { id: 'dpb', name: 'dpb', kind: 'remote', upstreamUrl: 'https://dpb.example/mcp', auth: 'header', headerNames: ['Authorization'] }
const FILES: ToolkitEntry = { id: 'files', name: 'files', kind: 'stdio', command: 'npx', args: ['-y', 'files-mcp'], envNames: ['API_KEY'], machines: 'all' }

const SETTINGS: ToolkitSettings = {
  list: [DPB, FILES],
  proxyBase: BASE,
  credential: TOKEN,
  stdioEnv: { files: { API_KEY: 'env-secret-value' } },
}

const MINE = { type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer user-secret-value' } }
const LOCAL = { type: 'stdio', command: 'uvx', args: ['thing'], env: { KEY: 'user-key-value' } }

function rig(behavior: 'store' | 'fail' | 'inert' = 'store') {
  const r = serviceRig(behavior)
  mkdirSync(join(r.home, '.claude'), { recursive: true })
  mkdirSync(join(r.home, '.codex'), { recursive: true })
  mkdirSync(join(r.home, '.gemini'), { recursive: true })
  put(join(r.home, '.claude.json'), JSON.stringify({ mcpServers: { mine: MINE, local: LOCAL } }, null, 2) + '\n')
  put(join(r.home, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { mine: MINE } }, null, 2) + '\n', 0o644)
  return r
}

async function settled(r: ReturnType<typeof rig>, count = 1): Promise<void> {
  const start = Date.now()
  while (r.statuses.length < count) {
    if (Date.now() - start > 5000) throw new Error('no status was sent')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('toolkit service', () => {
  test('stores the credential and stdio env with mode 600, writes every provider and reports status', async () => {
    const r = rig()
    r.service.apply(SETTINGS)
    await settled(r)
    expect(r.errors).toEqual([])
    expect(statSync(credentialPath(r.scherffHome)).mode & 0o777).toBe(0o600)
    expect(text(credentialPath(r.scherffHome)).trim()).toBe(TOKEN)
    expect(statSync(stdioEnvPath(r.scherffHome, 'files')).mode & 0o777).toBe(0o600)
    expect(json(stdioEnvPath(r.scherffHome, 'files'))).toEqual({ API_KEY: 'env-secret-value' })
    const gemini = json(join(r.home, '.gemini', 'settings.json')).mcpServers as Record<string, Record<string, unknown>>
    expect(gemini.dpb).toEqual({ httpUrl: `${BASE}/dpb`, headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(statSync(join(r.home, '.gemini', 'settings.json')).mode & 0o777).toBe(0o600)
    const anti = json(join(r.home, '.gemini', 'config', 'mcp_config.json')).mcpServers as Record<string, Record<string, unknown>>
    expect(anti.dpb?.serverUrl).toBe(`${BASE}/dpb`)
    expect(text(join(r.home, '.codex', 'config.toml'))).toContain(`url = "${BASE}/dpb"`)
    expect(statSync(join(r.home, '.codex', 'config.toml')).mode & 0o777).toBe(0o600)
    const claude = json(join(r.home, '.claude.json')).mcpServers as Record<string, Record<string, unknown>>
    expect(claude.dpb?.url).toBe(`${BASE}/dpb`)
    expect(claude.mine).toEqual(MINE)
    const status = r.statuses[0]
    expect(status?.credential).toBe(true)
    expect(
      status?.entries
        .filter((entry) => entry.id === 'dpb')
        .map((entry) => `${entry.provider}:${entry.accountId}:${entry.state}`)
        .sort(),
    ).toEqual(['antigravity:default:written', 'claude:default:written', 'codex:default:written', 'gemini-cli:default:written'])
    expect(status?.found.map((item) => `${item.provider}:${item.name}`).sort()).toEqual(['claude:local', 'claude:mine', 'gemini-cli:mine'])
    expect(JSON.stringify(status)).not.toContain('user-secret-value')
    expect(JSON.stringify(status)).not.toContain('env-secret-value')
    expect(JSON.stringify(status)).not.toContain(TOKEN)
  })

  test('a later settings message without a credential keeps the stored one, and runs are serialized in order', async () => {
    const r = rig()
    r.service.apply(SETTINGS)
    r.service.apply({ ...SETTINGS, credential: undefined, list: [FILES] })
    await settled(r, 2)
    expect(r.statuses[1]?.credential).toBe(true)
    expect(text(credentialPath(r.scherffHome)).trim()).toBe(TOKEN)
    expect(r.statuses[1]?.entries.every((entry) => entry.id === 'files')).toBe(true)
    const claude = json(join(r.home, '.claude.json')).mcpServers as Record<string, unknown>
    expect(claude.dpb).toBeUndefined()
    expect(claude.files).toBeDefined()
    expect(claude.mine).toEqual(MINE)
  })

  test('reports credential false until the hub has sent one and writes no remote entry without a proxy base', async () => {
    const r = rig()
    r.service.apply({ ...SETTINGS, credential: undefined, proxyBase: '' })
    await settled(r)
    expect(r.statuses[0]?.credential).toBe(false)
    expect(existsSync(credentialPath(r.scherffHome))).toBe(false)
    expect(r.statuses[0]?.entries.some((entry) => entry.id === 'dpb')).toBe(false)
  })

  test('account changes before any settings do nothing and after settings run again', async () => {
    const r = rig()
    r.service.accountsChanged()
    expect(r.statuses).toEqual([])
    r.service.apply(SETTINGS)
    await settled(r)
    r.service.accountsChanged()
    await settled(r, 2)
    expect(r.statuses[1]?.entries.every((entry) => entry.state === 'written')).toBe(true)
  })

  test('import returns the real values of a foreign entry and refuses Scherff entries and missing ones', async () => {
    const r = rig()
    r.service.apply(SETTINGS)
    await settled(r)
    const target = { provider: 'claude', accountId: 'default' }
    expect(await r.service.importEntry({ ...target, name: 'mine' })).toEqual({
      kind: 'remote',
      upstreamUrl: 'https://x.example/mcp',
      headers: { Authorization: 'Bearer user-secret-value' },
    })
    expect(await r.service.importEntry({ ...target, name: 'local' })).toEqual({
      kind: 'stdio',
      command: 'uvx',
      args: ['thing'],
      env: { KEY: 'user-key-value' },
    })
    expect(await rejection(r.service.importEntry({ ...target, name: 'dpb' }))).toBe('toolkit_not_foreign')
    expect(await rejection(r.service.importEntry({ ...target, name: 'nope' }))).toBe('toolkit_not_found')
    expect(await rejection(r.service.importEntry({ provider: 'codex', accountId: 'other', name: 'mine' }))).toBe('toolkit_not_found')
  })

  test('replace backs the original up with mode 600, swaps in the Scherff copy and leaves other entries alone', async () => {
    const r = rig()
    put(join(r.home, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { dpb: MINE, mine: MINE } }, null, 2) + '\n', 0o644)
    r.service.apply({ ...SETTINGS, list: [DPB] })
    await settled(r)
    expect(r.statuses[0]?.entries.find((entry) => entry.provider === 'gemini-cli')?.state).toBe('clash')
    const { backup } = await r.service.replaceEntry({ provider: 'gemini-cli', accountId: 'default', name: 'dpb' })
    expect(backup.startsWith(join(r.scherffHome, 'toolkit', 'backup', 'settings.json-'))).toBe(true)
    expect(statSync(backup).mode & 0o777).toBe(0o600)
    expect(json(backup)).toEqual({ file: join(r.home, '.gemini', 'settings.json'), name: 'dpb', entry: MINE })
    const servers = json(join(r.home, '.gemini', 'settings.json')).mcpServers as Record<string, unknown>
    expect(servers.dpb).toEqual({ httpUrl: `${BASE}/dpb`, headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(servers.mine).toEqual(MINE)
    expect(r.statuses.at(-1)?.entries.find((entry) => entry.provider === 'gemini-cli')?.state).toBe('written')
    expect(readdirSync(join(r.scherffHome, 'toolkit', 'backup'))).toHaveLength(1)
  })

  test('replace works for a Codex entry outside the Scherff block and refuses what is not in the list', async () => {
    const r = rig()
    put(join(r.home, '.codex', 'config.toml'), 'model = "gpt-5"\n\n[mcp_servers.dpb]\nurl = "https://old.example/mcp"\n\n[mcp_servers.keep]\ncommand = "uvx"\n')
    r.service.apply(SETTINGS)
    await settled(r)
    expect(await rejection(r.service.replaceEntry({ provider: 'codex', accountId: 'default', name: 'unlisted' }))).toBe('toolkit_not_in_list')
    const { backup } = await r.service.replaceEntry({ provider: 'codex', accountId: 'default', name: 'dpb' })
    expect((json(backup).entry as Record<string, unknown>).url).toBe('https://old.example/mcp')
    const toml = Bun.TOML.parse(text(join(r.home, '.codex', 'config.toml'))) as { model: string; mcp_servers: Record<string, Record<string, unknown>> }
    expect(toml.model).toBe('gpt-5')
    expect(toml.mcp_servers.keep).toEqual({ command: 'uvx' })
    expect(toml.mcp_servers.dpb?.url).toBe(`${BASE}/dpb`)
    expect(text(join(r.home, '.codex', 'config.toml'))).not.toContain('old.example')
  })

  test('forget lets go of an edited entry only and refuses unedited, foreign and missing ones', async () => {
    const r = rig()
    r.service.apply(SETTINGS)
    await settled(r)
    const file = join(r.home, '.gemini', 'settings.json')
    const edited = json(file)
    const servers = edited.mcpServers as Record<string, Record<string, unknown>>
    servers.dpb = { ...servers.dpb, headers: { Authorization: 'Bearer mine' } }
    put(file, JSON.stringify(edited, null, 2) + '\n')
    await r.service.forgetEntry({ provider: 'gemini-cli', accountId: 'default', name: 'dpb' })
    expect((json(file).mcpServers as Record<string, Record<string, unknown>>).dpb?.headers).toEqual({ Authorization: 'Bearer mine' })
    expect(r.manifest().find(file, 'dpb')).toBeUndefined()
    const anti = join(r.home, '.gemini', 'config', 'mcp_config.json')
    const before = text(anti)
    expect(await rejection(r.service.forgetEntry({ provider: 'antigravity', accountId: 'default', name: 'dpb' }))).toBe('toolkit_not_changed')
    expect(text(anti)).toBe(before)
    expect(r.manifest().find(anti, 'dpb')).toBeDefined()
    expect(await rejection(r.service.forgetEntry({ provider: 'claude', accountId: 'default', name: 'mine' }))).toBe('toolkit_not_changed')
    expect(await rejection(r.service.forgetEntry({ provider: 'claude', accountId: 'default', name: 'nope' }))).toBe('toolkit_not_changed')
    expect((json(join(r.home, '.claude.json')).mcpServers as Record<string, unknown>).mine).toEqual(MINE)
    const last = r.statuses.at(-1)
    expect(last?.entries.some((entry) => entry.provider === 'gemini-cli' && entry.id === 'dpb')).toBe(false)
  })

  test('replace keeps the original when the Scherff copy cannot be written because no credential has arrived', async () => {
    const r = rig()
    const file = join(r.home, '.gemini', 'settings.json')
    put(file, JSON.stringify({ mcpServers: { dpb: MINE } }, null, 2) + '\n', 0o644)
    r.service.apply({ ...SETTINGS, list: [DPB], credential: undefined })
    await settled(r)
    const before = text(file)
    expect(await rejection(r.service.replaceEntry({ provider: 'gemini-cli', accountId: 'default', name: 'dpb' }))).toBe('internal')
    expect(text(file)).toBe(before)
    expect((json(file).mcpServers as Record<string, unknown>).dpb).toEqual(MINE)
    expect(existsSync(join(r.scherffHome, 'toolkit', 'backup'))).toBe(false)
  })

  test('a replace whose restore also fails names the backup that holds the original', async () => {
    const r = rig()
    const mineEntry: ToolkitEntry = { ...DPB, id: 'mine', name: 'mine' }
    r.service.apply({ ...SETTINGS, list: [mineEntry] })
    await settled(r)
    const file = join(r.home, '.claude.json')
    const { exec } = r.fake
    r.fake.exec = async (cmd, options) => {
      const result = await exec(cmd, options)
      if (cmd[2] === 'add-json') put(file, '{ not json')
      return result
    }
    const message = await failureDetail(r.service.replaceEntry({ provider: 'claude', accountId: 'default', name: 'mine' }))
    const backups = readdirSync(join(r.scherffHome, 'toolkit', 'backup'))
    expect(backups).toHaveLength(1)
    expect(message).toContain('could not be put back')
    expect(message).toContain(join(r.scherffHome, 'toolkit', 'backup', backups[0] ?? ''))
  })

  test('replace of an entry Scherff wrote and the user edited writes the Scherff copy', async () => {
    const r = rig()
    r.service.apply({ ...SETTINGS, list: [DPB] })
    await settled(r)
    const file = join(r.home, '.gemini', 'settings.json')
    const edited = json(file)
    const servers = edited.mcpServers as Record<string, Record<string, unknown>>
    servers.dpb = { ...servers.dpb, headers: { Authorization: 'Bearer mine' } }
    put(file, JSON.stringify(edited, null, 2) + '\n')
    await r.service.replaceEntry({ provider: 'gemini-cli', accountId: 'default', name: 'dpb' })
    expect((json(file).mcpServers as Record<string, unknown>).dpb).toEqual({ httpUrl: `${BASE}/dpb`, headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(r.statuses.at(-1)?.entries.find((entry) => entry.provider === 'gemini-cli')?.state).toBe('written')
  })
})

describe('toolkit service and hub connections', () => {
  const ONE = { id: 'aaaa0001', kind: 'anthropic' as const, label: 'Work API' }

  function connectionRig() {
    const syncs: { connections: unknown; credential: string; credentialFile: string }[] = []
    const holder: { home: string } = { home: '' }
    const rigged = serviceRig('store', {
      sync: (input) => {
        const file = credentialPath(holder.home)
        syncs.push({ ...input, credentialFile: existsSync(file) ? text(file).trim() : '' })
      },
    })
    holder.home = rigged.scherffHome
    return { ...rigged, syncs }
  }

  test('syncs the list after storing the credential', async () => {
    const r = connectionRig()
    r.service.apply({ ...SETTINGS, connections: [ONE] })
    await settled(r)
    expect(r.syncs).toEqual([{ connections: [ONE], credential: TOKEN, credentialFile: TOKEN }])
  })

  test('an empty list is synced and an undefined list is not', async () => {
    const r = connectionRig()
    r.service.apply({ ...SETTINGS, connections: [] })
    await settled(r)
    expect(r.syncs).toHaveLength(1)
    const old = connectionRig()
    old.service.apply(SETTINGS)
    await settled(old)
    expect(old.syncs).toEqual([])
  })

  test('without a credential nothing is synced', async () => {
    const r = connectionRig()
    r.service.apply({ list: [], proxyBase: BASE, connections: [ONE] })
    await settled(r)
    expect(r.syncs).toEqual([])
  })

  test('a failing sync is reported and the MCP entries are still written', async () => {
    const r = serviceRig('store', {
      sync: () => {
        throw new Error('sync broke')
      },
    })
    mkdirSync(join(r.home, '.gemini'), { recursive: true })
    r.service.apply({ ...SETTINGS, connections: [ONE] })
    await settled(r)
    expect(r.errors).toHaveLength(1)
    expect(r.statuses[0]?.entries.length).toBeGreaterThan(0)
  })
})
