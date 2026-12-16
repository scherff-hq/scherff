import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { applyToolkit, scanToolkit } from '../src/toolkit/apply'
import { credentialPath, stdioEnvPath, stdioSpecPath } from '../src/toolkit/paths'
import { pruneStdio, removeStdio, stdioLaunchPlan, writeStdioEnv, writeStdioSpec } from '../src/toolkit/stdio'
import { cleanupDirs, tempDir } from './support/sessions'
import { fakeClaude, json, put, REMOTE, STDIO, text, TOKEN, toolkitRoots } from './support/toolkit'

afterEach(cleanupDirs)

const AGENT_DIR = join(import.meta.dir, '..')

function run(script: string, env: Record<string, string>, args: string[] = []) {
  const proc = Bun.spawnSync([process.execPath, join(AGENT_DIR, 'bin', script), ...args], {
    env: { PATH: process.env.PATH ?? '', ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() }
}

describe('stdio launch files', () => {
  test('spec and env files are written with mode 600 and merged into the launch plan', () => {
    const home = tempDir()
    writeStdioSpec(home, { name: 'files', kind: 'stdio', command: 'npx', args: ['-y', 'x'] })
    writeStdioEnv(home, 'files', { API_KEY: 'secret-1' })
    expect(statSync(stdioSpecPath(home, 'files')).mode & 0o777).toBe(0o600)
    expect(statSync(stdioEnvPath(home, 'files')).mode & 0o777).toBe(0o600)
    const plan = stdioLaunchPlan(home, 'files', { PATH: '/bin', DROP: undefined })
    expect(plan.cmd).toEqual(['npx', '-y', 'x'])
    expect(plan.env).toEqual({ PATH: '/bin', API_KEY: 'secret-1' })
  })

  test('works without an env file, rejects path-like names and prunes dropped entries', () => {
    const home = tempDir()
    writeStdioSpec(home, { name: 'a', kind: 'stdio', command: 'x', args: [] })
    writeStdioSpec(home, { name: 'b', kind: 'stdio', command: 'x', args: [] })
    writeStdioEnv(home, 'b', { K: 'v' })
    expect(stdioLaunchPlan(home, 'a', {}).env).toEqual({})
    expect(() => stdioLaunchPlan(home, '../x', {})).toThrow()
    pruneStdio(home, ['a'])
    expect(existsSync(stdioSpecPath(home, 'b'))).toBe(false)
    expect(existsSync(stdioEnvPath(home, 'b'))).toBe(false)
    expect(existsSync(stdioSpecPath(home, 'a'))).toBe(true)
    removeStdio(home, 'a')
    expect(existsSync(stdioSpecPath(home, 'a'))).toBe(false)
  })
})

describe('toolkit bins', () => {
  test('toolkit-header prints the bearer header as json', () => {
    const home = tempDir()
    put(credentialPath(home), `${TOKEN}\n`)
    const result = run('toolkit-header.ts', { SCHERFF_DIR: home })
    expect(result.code).toBe(0)
    expect(JSON.parse(result.out)).toEqual({ Authorization: `Bearer ${TOKEN}` })
  })

  test('toolkit-header fails with a clear message when the credential is missing', () => {
    const result = run('toolkit-header.ts', { SCHERFF_DIR: tempDir() })
    expect(result.code).toBe(1)
    expect(result.err).toContain('no toolkit credential')
    expect(result.out).toBe('')
  })

  test('toolkit-exec runs the real command with the secret env and passes its exit code', () => {
    const home = tempDir()
    writeStdioSpec(home, { name: 'echo', kind: 'stdio', command: process.execPath, args: ['-e', 'console.log(process.env.API_KEY); process.exit(3)'] })
    writeStdioEnv(home, 'echo', { API_KEY: 'from-env-file' })
    const result = run('toolkit-exec.ts', { SCHERFF_DIR: home }, ['echo'])
    expect(result.out.trim()).toBe('from-env-file')
    expect(result.code).toBe(3)
  })

  test('toolkit-exec reports an unknown entry and a missing name', () => {
    const home = tempDir()
    expect(run('toolkit-exec.ts', { SCHERFF_DIR: home }, ['nope']).code).toBe(1)
    expect(run('toolkit-exec.ts', { SCHERFF_DIR: home }).code).toBe(2)
  })
})

describe('applyToolkit', () => {
  test('writes every present provider, drops removed entries and saves the manifest', async () => {
    const roots = toolkitRoots()
    put(join(roots.home, '.gemini', 'keep'), '')
    put(join(roots.home, '.codex', 'keep'), '')
    put(join(roots.home, '.claude.json'), '{"mcpServers":{}}\n')
    const fake = fakeClaude(roots.home)
    const ctx = { ...roots.ctx, exec: fake.exec }
    const first = await applyToolkit(ctx, [REMOTE, STDIO])
    expect(first.map((r) => r.provider)).toEqual(['claude', 'antigravity', 'gemini-cli', 'codex'])
    expect(first.flatMap((r) => r.results.map((x) => x.state))).toEqual(Array<'written'>(8).fill('written'))
    expect(existsSync(stdioSpecPath(roots.scherffHome, 'files'))).toBe(true)
    expect(roots.manifest().forFile(join(roots.home, '.codex', 'config.toml'))).toHaveLength(2)
    const second = await applyToolkit(ctx, [REMOTE])
    expect(second.flatMap((r) => r.results.filter((x) => x.name === 'files').map((x) => x.state))).toEqual(Array<'written'>(4).fill('written'))
    expect(existsSync(stdioSpecPath(roots.scherffHome, 'files'))).toBe(false)
    expect(Object.keys(json(join(roots.home, '.gemini', 'settings.json')).mcpServers as object)).toEqual(['dpb'])
    expect(text(join(roots.home, '.codex', 'config.toml'))).not.toContain('files')
    expect(roots.manifest().forFile(join(roots.home, '.claude.json'))).toHaveLength(1)
  })

  test('scanToolkit reports user entries from every present provider', async () => {
    const roots = toolkitRoots()
    put(join(roots.home, '.gemini', 'settings.json'), '{"mcpServers":{"g":{"httpUrl":"https://g.example","headers":{"Authorization":"Bearer zzz"}}}}')
    put(join(roots.home, '.codex', 'config.toml'), '[mcp_servers.c]\ncommand = "x"\n')
    const found = await scanToolkit(roots.ctx)
    expect(found.map((entry) => `${entry.provider}:${entry.name}`)).toEqual(['gemini-cli:g', 'codex:c'])
    expect(JSON.stringify(found)).not.toContain('zzz')
  })
})
