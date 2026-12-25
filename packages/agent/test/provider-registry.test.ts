import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { providerConfigSchema, ProviderRegistry, type ProviderConfig } from '../src/index'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const CODEX = { id: 'codex', label: 'Codex' }

const binary = (dir: string, name: string): string => {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, '#!/bin/sh\n')
  chmodSync(path, 0o755)
  return path
}

const setup = (configured: ProviderConfig[] = [], over: { sessionPath?: string; envPath?: string } = {}, withClaude = true) => {
  const userHome = tempDir('sh-reg-')
  if (withClaude) binary(join(userHome, '.local', 'bin'), 'claude')
  const registry = () => new ProviderRegistry({ configured, userHome, envPath: '', ...over })
  return { userHome, registry }
}

const geminiOf = (registry: ProviderRegistry): ProviderConfig | undefined => registry.active.find((p) => p.id === 'gemini')

describe('built-in providers', () => {
  test('a machine without the Gemini binary lists it as installable and has no provider', () => {
    const { registry } = setup()
    const r = registry()
    expect(r.active).toEqual([])
    expect(r.installable()).toEqual([{ id: 'gemini', label: 'Gemini' }, CODEX])
  })

  test('finds the binary in the user local bin and defines Gemini with absolute paths', () => {
    const { userHome, registry } = setup()
    const agy = binary(join(userHome, '.local', 'bin'), 'agy')
    const r = registry()
    const gemini = geminiOf(r)
    expect(gemini?.cmd).toEqual([agy, 'acp'])
    expect(gemini?.resume).toBe(true)
    expect(gemini?.login?.cmd).toEqual([agy, 'acp', '--login'])
    expect(gemini?.usage).toMatchObject({ cmd: [agy, 'usage', '--json'], format: 'antigravity' })
    expect(gemini?.accounts?.isolation).toBe('home')
    expect(gemini?.accounts?.private).toEqual(['.gemini'])
    expect(gemini?.accounts?.shared).toContain('.gemini/antigravity-cli/conversations')
    expect(r.installable()).toEqual([CODEX])
  })

  test('looks in the session path first, then the process path, then the user local bin', () => {
    const { userHome, registry } = setup([], {})
    const fromSession = binary(join(userHome, 'session'), 'agy')
    const fromProcess = binary(join(userHome, 'process'), 'agy')
    binary(join(userHome, '.local', 'bin'), 'agy')
    const both = new ProviderRegistry({ configured: [], userHome, sessionPath: join(userHome, 'session'), envPath: join(userHome, 'process') })
    expect(geminiOf(both)?.cmd[0]).toBe(fromSession)
    const processOnly = new ProviderRegistry({ configured: [], userHome, envPath: join(userHome, 'process') })
    expect(geminiOf(processOnly)?.cmd[0]).toBe(fromProcess)
    expect(geminiOf(registry())?.cmd[0]).toBe(join(userHome, '.local', 'bin', 'agy'))
  })

  test('a directory or a file that is not executable does not count as the binary', () => {
    const { userHome, registry } = setup()
    mkdirSync(join(userHome, '.local', 'bin', 'agy'), { recursive: true })
    expect(registry().active).toEqual([])
    const plain = join(userHome, 'plain')
    mkdirSync(plain)
    writeFileSync(join(plain, 'agy'), 'x', { mode: 0o644 })
    expect(new ProviderRegistry({ configured: [], userHome, envPath: plain }).active).toEqual([])
  })

  test('GH_TOKEN is best effort and only wired when gh exists, as an absolute path', () => {
    const { userHome, registry } = setup()
    binary(join(userHome, '.local', 'bin'), 'agy')
    expect(geminiOf(registry())?.accounts?.envFromBestEffort).toEqual({})
    const gh = binary(join(userHome, 'tools'), 'gh')
    const withGh = new ProviderRegistry({ configured: [], userHome, envPath: join(userHome, 'tools') })
    const accounts = geminiOf(withGh)?.accounts
    expect(accounts?.envFromBestEffort).toEqual({ GH_TOKEN: [gh, 'auth', 'token'] })
    expect(accounts?.envFrom).toEqual({})
  })

  test('an agent.json entry with the same id wins and is never listed as installable', () => {
    const own = providerConfigSchema.parse({ id: 'gemini', label: 'Mine', cmd: ['/opt/g', '--acp'] })
    const { userHome, registry } = setup([own])
    binary(join(userHome, '.local', 'bin'), 'agy')
    const r = registry()
    expect(r.active).toEqual([own])
    expect(r.installable()).toEqual([CODEX])
    expect(r.activate('gemini')).toBe(true)
    expect(r.active).toEqual([own])
  })

  test('activate adds the provider into the same array once the binary appears and reports false before that', () => {
    const { userHome, registry } = setup()
    const r = registry()
    const shared = r.active
    expect(r.activate('gemini')).toBe(false)
    binary(join(userHome, '.local', 'bin'), 'agy')
    expect(r.activate('gemini')).toBe(true)
    expect(r.activate('gemini')).toBe(true)
    expect(shared).toBe(r.active)
    expect(shared.map((p) => p.id)).toEqual(['gemini'])
    expect(r.installable()).toEqual([CODEX])
    expect(r.activate('nope')).toBe(false)
  })

  test('a machine without Claude lists it as installable and finds it once the binary appears', () => {
    const { userHome, registry } = setup([], {}, false)
    const r = registry()
    expect(r.installable()).toEqual([{ id: 'claude', label: 'Claude' }, { id: 'gemini', label: 'Gemini' }, CODEX])
    expect(r.activate('claude')).toBe(false)
    binary(join(userHome, '.local', 'bin'), 'claude')
    expect(r.activate('claude')).toBe(true)
    expect(r.installable().map((p) => p.id)).toEqual(['gemini', 'codex'])
    expect(r.active).toEqual([])
  })

  test('a recorded claude-path binary counts as Claude being installed', () => {
    const userHome = tempDir('sh-reg-')
    const home = tempDir('sh-reg-home-')
    const real = binary(join(userHome, 'opt'), 'claude')
    writeFileSync(join(home, 'claude-path'), real)
    const r = new ProviderRegistry({ configured: [], userHome, home, envPath: '' })
    expect(r.installable().map((p) => p.id)).toEqual(['gemini', 'codex'])
  })
})
