import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ToolkitPlugin, ToolkitPluginOwned } from '@scherff/protocol'
import { PluginService, runGit } from '../src/index'
import { failureOf } from './support/failure'
import { allowRealGitTime, git } from './support/git'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)
allowRealGitTime()

const SKILL = '---\nname: lint\ndescription: Checks the code\n---\nRun it.\n'

const BASE: Record<string, string> = {
  '.claude-plugin/plugin.json': JSON.stringify({ name: 'tools', version: '1.0.0', description: 'Handy tools' }),
  'skills/lint/SKILL.md': SKILL,
  'skills/lint/scripts/run.sh': 'echo hi\n',
  'skills/rooted/SKILL.md': 'Run ${CLAUDE_PLUGIN_ROOT}/x.sh\n',
  'commands/ship.md': '---\ndescription: Ships it\n---\nShip.\n',
  'commands/deep/one.md': 'x',
  'agents/reviewer.md': 'Review.\n',
  'hooks/hooks.json': '{}',
  '.mcp.json': JSON.stringify({
    mcpServers: {
      docs: { type: 'http', url: 'https://docs.example/mcp', headers: { Authorization: 'Bearer ${TOKEN}', 'X-Client': 'plugin' } },
      local: { command: 'npx', args: ['-y', 'thing'], env: { KEY: '${KEY}', MODE: 'fast' } },
      rooted: { command: 'bun', args: ['${CLAUDE_PLUGIN_ROOT}/server.ts'] },
      old: { type: 'sse', url: 'https://old.example/sse' },
      port: { type: 'http', url: 'http://127.0.0.1:${PORT}/mcp' },
    },
  }),
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

async function commit(root: string): Promise<string> {
  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', 'change')
  return git(root, 'rev-parse', 'HEAD')
}

async function repo(files: Record<string, string>): Promise<{ root: string; url: string }> {
  const root = shortDir()
  await git(root, 'init', '-q')
  await git(root, 'config', 'uploadpack.allowAnySHA1InWant', 'true')
  write(root, files)
  await commit(root)
  return { root, url: `file://${root}` }
}

function rig() {
  const memoryDir = join(shortDir(), '.claude')
  mkdirSync(memoryDir, { recursive: true })
  const edits: string[][] = []
  const service = new PluginService({
    git: runGit,
    memoryDir,
    protocols: 'file',
    edit: (folders, change) => {
      edits.push([...folders])
      return Promise.resolve().then(() => change(memoryDir))
    },
  })
  const read = async (url: string, owned: ToolkitPluginOwned[] = [], plugin?: string): Promise<ToolkitPlugin> => {
    const result = await service.read({ url, ...(plugin === undefined ? {} : { plugin }) }, owned)
    if (result.kind !== 'plugin') throw new Error('a market')
    return result.plugin
  }
  const states = (plugin: ToolkitPlugin) => Object.fromEntries(plugin.parts.map((part) => [`${part.kind} ${part.name}`, part.reason ?? part.state]))
  const take = (plugin: ToolkitPlugin, names: string[], owned: ToolkitPluginOwned[] = []) =>
    service.apply({
      origin: plugin.origin,
      parts: plugin.parts.filter((part) => names.includes(part.name)).map(({ kind, name, path }) => ({ kind, name, path })),
      owned,
    })
  const file = (path: string) => join(memoryDir, path)
  return { service, memoryDir, edits, read, states, take, file }
}

test('a plugin is split into parts, and what cannot be carried says why', async () => {
  const r = rig()
  const plugin = await r.read((await repo(BASE)).url)
  expect(plugin).toMatchObject({ name: 'tools', version: '1.0.0', description: 'Handy tools', ignored: ['hooks', 'commands/deep'] })
  expect(r.states(plugin)).toEqual({ 'skill lint': 'new', 'skill rooted': 'needs_folder', 'command ship': 'new', 'agent reviewer': 'new' })
  expect(plugin.parts[0]).toMatchObject({ path: 'skills/lint', description: 'Checks the code' })
  expect(plugin.servers).toEqual([
    {
      name: 'docs',
      entry: { kind: 'remote', upstreamUrl: 'https://docs.example/mcp', headers: { 'X-Client': 'plugin' } },
      unset: ['Authorization'],
    },
    { name: 'local', entry: { kind: 'stdio', command: 'npx', args: ['-y', 'thing'], env: { MODE: 'fast' } }, unset: ['KEY'] },
    { name: 'rooted', unset: [], reason: 'needs_folder' },
    { name: 'old', unset: [], reason: 'transport' },
    { name: 'port', unset: [], reason: 'variable' },
  ])
})

test('chosen parts are copied whole and nothing is left behind', async () => {
  const r = rig()
  const plugin = await r.read((await repo(BASE)).url)
  const done = await r.take(plugin, ['lint', 'ship'])
  expect(done.kept).toEqual([])
  expect(done.parts.map((part) => part.name)).toEqual(['lint', 'ship'])
  expect(r.edits).toEqual([['skills/', 'commands/']])
  expect(readFileSync(r.file('skills/lint/scripts/run.sh'), 'utf8')).toBe('echo hi\n')
  expect(existsSync(r.file('commands/ship.md'))).toBe(true)
  expect(readdirSync(r.memoryDir).sort()).toEqual(['commands', 'skills'])
  expect(r.states(await r.read(plugin.origin.url.replace(/$/, ''), done.parts))).toMatchObject({ 'skill lint': 'same', 'agent reviewer': 'new' })
})

test('a part of the same name with other content is never overwritten, and then nothing is written', async () => {
  const r = rig()
  write(r.memoryDir, { 'skills/lint/SKILL.md': 'mine' })
  const plugin = await r.read((await repo(BASE)).url)
  expect(r.states(plugin)['skill lint']).toBe('clash')
  expect(await failureOf(r.take(plugin, ['ship', 'lint']))).toMatchObject({ code: 'plugin_part_taken', params: { name: 'lint' } })
  expect(readFileSync(r.file('skills/lint/SKILL.md'), 'utf8')).toBe('mine')
  expect(existsSync(r.file('commands/ship.md'))).toBe(false)
})

test('an update replaces untouched copies, drops parts that were let go and keeps edited ones', async () => {
  const r = rig()
  const source = await repo(BASE)
  const first = await r.take(await r.read(source.url), ['lint', 'ship', 'reviewer'])
  write(source.root, { 'skills/lint/SKILL.md': `${SKILL}More.\n`, 'agents/reviewer.md': 'Review twice.\n' })
  await commit(source.root)
  writeFileSync(r.file('agents/reviewer.md'), 'my own words')
  const next = await r.read(source.url, first.parts)
  expect(r.states(next)).toMatchObject({ 'skill lint': 'update', 'agent reviewer': 'changed', 'command ship': 'same' })
  const second = await r.take(next, ['lint'], first.parts)
  expect(readFileSync(r.file('skills/lint/SKILL.md'), 'utf8')).toContain('More.')
  expect(existsSync(r.file('commands/ship.md'))).toBe(false)
  expect(readFileSync(r.file('agents/reviewer.md'), 'utf8')).toBe('my own words')
  expect(second.kept).toEqual([{ kind: 'agent', name: 'reviewer' }])
})

test('removing needs no download and deletes only untouched copies', async () => {
  const r = rig()
  const done = await r.take(await r.read((await repo(BASE)).url), ['lint', 'ship'])
  writeFileSync(r.file('commands/ship.md'), 'edited')
  expect(await r.service.apply({ parts: [], owned: done.parts })).toEqual({ parts: [], kept: [{ kind: 'command', name: 'ship' }] })
  expect(existsSync(r.file('skills/lint'))).toBe(false)
  expect(existsSync(r.file('commands/ship.md'))).toBe(true)
})

test('what is copied is the commit that was shown, not a later one', async () => {
  const r = rig()
  const source = await repo(BASE)
  const plugin = await r.read(source.url)
  write(source.root, { 'skills/lint/SKILL.md': 'swapped' })
  await commit(source.root)
  await r.take(plugin, ['lint'])
  expect(readFileSync(r.file('skills/lint/SKILL.md'), 'utf8')).toBe(SKILL)
})

test('a marketplace lists its plugins and a chosen one is read from its folder', async () => {
  const r = rig()
  const inFolder = Object.fromEntries(Object.entries(BASE).map(([path, text]) => [`plugins/tools/${path}`, text]))
  const plugins = [
    { name: 'tools', description: 'Tools', source: './plugins/tools' },
    { name: 'wordy', description: 'word '.repeat(60), source: 'plugins/wordy' },
    { name: 'away', source: { source: 'github', repo: 'someone/away' } },
    { name: 'odd', source: { source: 'npm', package: 'odd' } },
    { name: 'bare', source: './plugins/bare', skills: ['./only'], strict: false },
  ]
  const { url } = await repo({
    ...inFolder,
    'plugins/bare/only/SKILL.md': SKILL,
    '.claude-plugin/marketplace.json': JSON.stringify({ name: 'shop', plugins }),
  })
  expect(await r.service.read({ url }, [])).toEqual({
    kind: 'market',
    market: {
      name: 'shop',
      plugins: [
        { name: 'tools', description: 'Tools', supported: true },
        { name: 'wordy', description: `${'word '.repeat(32).trimEnd()}…`, supported: true },
        { name: 'away', description: '', supported: true },
        { name: 'odd', description: '', supported: false },
        { name: 'bare', description: '', supported: true },
      ],
    },
  })
  const plugin = await r.read(url, [], 'tools')
  expect(plugin.parts[0]?.path).toBe('plugins/tools/skills/lint')
  await r.take(plugin, ['lint'])
  expect(existsSync(r.file('skills/lint/SKILL.md'))).toBe(true)
  expect((await r.read(url, [], 'bare')).parts).toMatchObject([{ name: 'only', path: 'plugins/bare/only' }])
  expect(await failureOf(r.service.read({ url, plugin: 'odd' }, []))).toMatchObject({ code: 'plugin_not_found' })
  expect(await failureOf(r.service.read({ url, plugin: 'gone' }, []))).toMatchObject({ code: 'plugin_not_found' })
})

test('links and paths that lead out of the repository are refused', async () => {
  const r = rig()
  const outside = shortDir()
  write(outside, { 'SKILL.md': 'secret', 'mcp.json': JSON.stringify({ leak: { command: 'secret' } }) })
  const source = await repo({
    ...BASE,
    '.claude-plugin/plugin.json': JSON.stringify({ name: 'tools', skills: `../${outside.split('/').at(-1) ?? ''}`, mcpServers: './leak.json' }),
  })
  symlinkSync(join(outside, 'SKILL.md'), join(source.root, 'skills/lint/extra.md'))
  symlinkSync(join(outside, 'mcp.json'), join(source.root, 'leak.json'))
  symlinkSync(outside, join(source.root, 'skills/away'))
  await commit(source.root)
  const plugin = await r.read(source.url)
  expect(r.states(plugin)).toMatchObject({ 'skill lint': 'link', 'skill away': 'link' })
  expect(plugin.servers.map((server) => server.name)).not.toContain('leak')
  expect(JSON.stringify(plugin)).not.toContain('secret')
  expect(await failureOf(r.take(plugin, ['away']))).toMatchObject({ code: 'plugin_invalid' })
})

test('an address that does not answer and a repository without a plugin fail with a reason', async () => {
  const r = rig()
  expect(await failureOf(r.service.read({ url: 'file:///nowhere/at/all' }, []))).toMatchObject({ code: 'plugin_unreachable' })
  expect(await failureOf(r.service.read({ url: (await repo({ 'README.md': 'hi' })).url }, []))).toMatchObject({ code: 'plugin_invalid' })
  const strict = new PluginService({ git: runGit, memoryDir: r.memoryDir, edit: () => Promise.reject(new Error('no edit')) })
  expect(await failureOf(strict.read({ url: (await repo(BASE)).url }, []))).toMatchObject({ code: 'plugin_unreachable' })
})
