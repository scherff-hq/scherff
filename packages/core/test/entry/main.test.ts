import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { loadAdapters, loadPlugins, runHub } from '../../src/index'
import type { Core } from '../../src/index'
import { rejection, until } from '../support/helpers'

const dirs: string[] = []
const cores: Core[] = []

afterEach(async () => {
  for (const core of cores.splice(0)) await core.stop()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function home(config?: object): string {
  const dir = mkdtempSync(join(tmpdir(), 'sh-'))
  dirs.push(dir)
  if (config !== undefined) writeFileSync(join(dir, 'hub.json'), JSON.stringify(config), { mode: 0o600 })
  return dir
}

function io() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (line: string) => out.push(line), err: (line: string) => err.push(line) } }
}

const env = (dir: string) => ({ SCHERFF_HUB_DIR: dir })

test('machine add prints the token once, list and revoke never print it', async () => {
  const dir = home()
  const add = io()
  expect(await runHub(['machine', 'add', 'MacBook'], env(dir), add.io)).toEqual({ code: 0 })
  expect(add.out).toHaveLength(1)
  const [id, token] = add.out[0]?.split(/\s+/) ?? []
  expect(id).toBe('macbook')
  expect(token?.length).toBeGreaterThan(20)
  const list = io()
  expect(await runHub(['machine', 'list'], env(dir), list.io)).toEqual({ code: 0 })
  expect(list.out).toEqual(['macbook MacBook'])
  expect(list.out.join('\n')).not.toContain(token ?? 'x')
  const revoke = io()
  expect(await runHub(['machine', 'revoke', 'macbook'], env(dir), revoke.io)).toEqual({ code: 0 })
  expect(revoke.out.join('\n')).not.toContain(token ?? 'x')
  const again = io()
  expect(await runHub(['machine', 'list'], env(dir), again.io)).toEqual({ code: 0 })
  expect(again.out).toEqual([])
  expect((await runHub(['machine', 'revoke', 'macbook'], env(dir), io().io)).code).toBe(1)
})

test('bad usage exits 2 and prints the usage', async () => {
  const dir = home()
  for (const argv of [[], ['machine'], ['machine', 'add'], ['machine', 'revoke'], ['nope']]) {
    const run = io()
    expect((await runHub(argv, env(dir), run.io)).code).toBe(2)
    expect(run.err.join('\n')).toContain('usage')
  }
})

test('the home folder is created private and an invalid hub.json is refused loudly', async () => {
  const dir = join(home(), 'nested')
  await runHub(['machine', 'list'], env(dir), io().io)
  expect(statSync(dir).mode & 0o777).toBe(0o700)
  const bad = home({ port: 'no' })
  const run = io()
  expect((await runHub(['machine', 'list'], env(bad), run.io)).code).toBe(1)
  expect(run.err.join('\n')).toContain('invalid hub config')
})

test('serve starts from hub.json, logs the bound address and returns the running core', async () => {
  const dir = home({ port: 0 })
  const run = io()
  const result = await runHub(['serve'], env(dir), run.io)
  if (result.core === undefined) throw new Error('serve returned no core')
  cores.push(result.core)
  expect(result.code).toBe(0)
  await until(() => run.out.some((line) => /listening on 127\.0\.0\.1:\d+/.test(line)))
})

test('adapters named in hub.json are imported and given their options, a broken one stops the start', async () => {
  const dir = home()
  const file = join(dir, 'adapter.ts')
  writeFileSync(file, `export function createAdapter(options) { return { id: options.id, start: async () => undefined, stop: async () => undefined } }\n`)
  const adapters = await loadAdapters([{ module: file, options: { id: 'custom' } }])
  expect(adapters.map((a) => a.id)).toEqual(['custom'])
  expect((await rejection(loadAdapters([{ module: join(dir, 'missing.ts') }]))).message).toContain('missing.ts')
  writeFileSync(join(dir, 'empty.ts'), 'export const x = 1\n')
  expect((await rejection(loadAdapters([{ module: join(dir, 'empty.ts') }]))).message).toContain('createAdapter')
})

test('plugins named in hub.json load from a local file and from a bare package name, a broken one stops the start', async () => {
  const dir = home()
  const file = join(dir, 'plugin.ts')
  writeFileSync(file, `export function createPlugin(options) { return { id: options.id, start: async () => undefined, stop: async () => undefined } }\n`)
  const pkg = join(dir, 'node_modules', 'sample-plugin-pkg')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'sample-plugin-pkg', type: 'module', main: 'index.js' }))
  writeFileSync(
    join(pkg, 'index.js'),
    `export function createPlugin() { return { id: 'from-package', start: async () => undefined, stop: async () => undefined } }\n`,
  )
  const plugins = await loadPlugins([{ module: file, options: { id: 'custom' } }, { module: 'sample-plugin-pkg' }], dir)
  expect(plugins.map((p) => p.id)).toEqual(['custom', 'from-package'])
  expect((await rejection(loadPlugins([{ module: join(dir, 'missing.ts') }]))).message).toContain('missing.ts')
  writeFileSync(join(dir, 'empty.ts'), 'export const x = 1\n')
  expect((await rejection(loadPlugins([{ module: join(dir, 'empty.ts') }]))).message).toContain('createPlugin')
})

test('serve loads the plugins of hub.json and stops them with the hub', async () => {
  const dir = home({ port: 0, plugins: [{ module: './plugin.ts', options: { id: 'sample' } }] })
  const marker = join(dir, 'marker')
  writeFileSync(
    join(dir, 'plugin.ts'),
    `import { writeFileSync } from 'node:fs'\nexport function createPlugin(options) { return { id: options.id, start: async (ctx) => { writeFileSync(${JSON.stringify(marker)}, 'started:' + typeof ctx.plugin.post) }, stop: async () => { writeFileSync(${JSON.stringify(marker)}, 'stopped') } } }\n`,
  )
  const run = io()
  const result = await runHub(['serve'], env(dir), run.io)
  if (result.core === undefined) throw new Error('serve returned no core')
  await until(() => run.out.some((line) => line.includes('listening')))
  expect(readFileSync(marker, 'utf8')).toBe('started:function')
  await result.core.stop()
  expect(readFileSync(marker, 'utf8')).toBe('stopped')
})
