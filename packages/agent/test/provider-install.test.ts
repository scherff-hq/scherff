import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AgentFailure,
  KNOWN_PROVIDERS,
  PROVIDER_INSTALL_TIMEOUT_MS,
  ProviderInstaller,
  ProviderRegistry,
  type Exec,
  type ExecOptions,
  type ExecResult,
} from '../src/index'
import { rejection } from './support/exec'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const SCRIPT = '#!/bin/bash\necho installing\n'

interface Run {
  cmd: string[]
  options: ExecOptions | undefined
  script: string
}

function setup(
  over: { fetch?: (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>; exec?: (run: Run) => Promise<ExecResult> } = {},
) {
  const home = tempDir('sh-inst-home-')
  const userHome = tempDir('sh-inst-user-')
  mkdirSync(join(userHome, '.local', 'bin'), { recursive: true })
  writeFileSync(join(userHome, '.local', 'bin', 'claude'), '#!/bin/sh\n', { mode: 0o755 })
  const registry = new ProviderRegistry({ configured: [], userHome, envPath: '' })
  const runs: Run[] = []
  const urls: string[] = []
  const announced: number[] = []
  const exec: Exec = (cmd, options) => {
    const run = { cmd, options, script: existsSync(cmd[1] ?? '') ? readFileSync(cmd[1] ?? '', 'utf8') : '' }
    runs.push(run)
    if (over.exec) return over.exec(run)
    const bin = join(userHome, '.local', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'agy'), '#!/bin/sh\n')
    chmodSync(join(bin, 'agy'), 0o755)
    return Promise.resolve({ code: 0, out: 'done' })
  }
  const fetcher = (url: string) => {
    urls.push(url)
    return over.fetch ? over.fetch(url) : Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(SCRIPT) })
  }
  let counter = 0
  const installer = new ProviderInstaller({
    registry,
    home,
    userHome,
    machine: 'Laptop',
    exec,
    fetch: fetcher,
    newId: () => `id${String(++counter)}`,
    announce: () => {
      announced.push(1)
    },
  })
  return { installer, registry, home, userHome, runs, urls, announced }
}

const failureOf = async (promise: Promise<unknown>): Promise<AgentFailure> => {
  try {
    await promise
  } catch (e) {
    if (e instanceof AgentFailure) return e
    throw e
  }
  throw new Error('did not fail')
}

describe('installing a known provider', () => {
  test('every catalog download address is https', () => {
    for (const { installUrl } of KNOWN_PROVIDERS) if (installUrl !== undefined) expect(installUrl.startsWith('https://')).toBe(true)
  })

  test('downloads the catalog script to a file inside the agent home, runs it with bash and the user home, then activates and announces', async () => {
    const s = setup()
    expect(s.registry.active).toEqual([])
    await s.installer.install('gemini')
    expect(s.urls).toEqual(['https://antigravity.google/cli/install.sh'])
    const run = s.runs[0]
    expect(run?.cmd[0]).toBe('bash')
    expect(run?.cmd[1]?.startsWith(join(s.home, 'install'))).toBe(true)
    expect(run?.script).toBe(SCRIPT)
    expect(run?.options?.env?.HOME).toBe(s.userHome)
    expect(run?.options?.timeoutMs).toBe(PROVIDER_INSTALL_TIMEOUT_MS)
    expect(s.registry.active.map((p) => p.id)).toEqual(['gemini'])
    expect(s.registry.installable().map((p) => p.id)).toEqual(['codex'])
    expect(s.announced).toHaveLength(1)
  })

  test('removes the downloaded script afterwards and keeps the folder private', async () => {
    const s = setup()
    await s.installer.install('gemini')
    expect(readdirSync(join(s.home, 'install'))).toEqual([])
    expect(statSync(join(s.home, 'install')).mode & 0o777).toBe(0o700)
  })

  test('the downloaded file is not readable by others while it exists', async () => {
    let mode = 0
    const s = setup({
      exec: (run) => {
        mode = statSync(run.cmd[1] ?? '').mode & 0o777
        return Promise.resolve({ code: 1, out: 'stop' })
      },
    })
    await rejection(s.installer.install('gemini'))
    expect(mode & 0o077).toBe(0)
  })

  test('accepts only catalog ids and never reaches the network or a shell for anything else', async () => {
    const s = setup()
    for (const id of ['https://evil.example/x.sh', 'rm -rf /', '', 'GEMINI']) {
      const failure = await failureOf(s.installer.install(id))
      expect(failure.code).toBe('provider_not_installable')
    }
    expect(s.urls).toEqual([])
    expect(s.runs).toEqual([])
  })

  test('two requests for the same provider run the install once and share the result', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const s = setup({ fetch: async () => (await gate, { ok: true, status: 200, text: () => Promise.resolve(SCRIPT) }) })
    const first = s.installer.install('gemini')
    const second = s.installer.install('gemini')
    release()
    await Promise.all([first, second])
    expect(s.urls).toHaveLength(1)
    expect(s.runs).toHaveLength(1)
    expect(s.announced).toHaveLength(1)
    await s.installer.install('gemini')
    expect(s.runs).toHaveLength(1)
  })

  test('a failed download is an agent error with a short masked reason and nothing is run', async () => {
    const s = setup({ fetch: () => Promise.reject(new Error('connect failed https://user:pw123@host.example/x Bearer tok-9')) })
    const failure = await failureOf(s.installer.install('gemini'))
    expect(failure.code).toBe('provider_install_failed')
    expect(failure.detail).not.toContain('pw123')
    expect(failure.detail).not.toContain('tok-9')
    expect(failure.detail?.length).toBeLessThanOrEqual(300)
    expect(s.runs).toEqual([])
    expect(s.registry.active).toEqual([])
    expect(s.announced).toEqual([])
  })

  test('a non-ok download answers with its status', async () => {
    const s = setup({ fetch: () => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') }) })
    expect((await failureOf(s.installer.install('gemini'))).detail).toContain('503')
  })

  test('a non-zero exit fails with the last output line masked, and a later try can run again', async () => {
    let attempt = 0
    const s = setup({
      exec: (run) => {
        attempt += 1
        if (attempt === 1) return Promise.resolve({ code: 3, out: 'step one\nfetching https://u:secretpw@h.example/a\n\n' })
        mkdirSync(join(s.userHome, '.local', 'bin'), { recursive: true })
        writeFileSync(join(s.userHome, '.local', 'bin', 'agy'), '#!/bin/sh\n', { mode: 0o755 })
        return Promise.resolve({ code: 0, out: run.cmd.join(' ') })
      },
    })
    const failure = await failureOf(s.installer.install('gemini'))
    expect(failure.code).toBe('provider_install_failed')
    expect(failure.detail).toContain('fetching')
    expect(failure.detail).not.toContain('secretpw')
    expect(s.registry.active).toEqual([])
    await s.installer.install('gemini')
    expect(s.registry.active.map((p) => p.id)).toEqual(['gemini'])
  })

  test('an install that leaves no binary behind fails', async () => {
    const s = setup({ exec: () => Promise.resolve({ code: 0, out: 'ok' }) })
    const failure = await failureOf(s.installer.install('gemini'))
    expect(failure.code).toBe('provider_install_failed')
    expect(s.announced).toEqual([])
  })

  test('a provider whose binary is already there is activated without downloading', async () => {
    const s = setup()
    mkdirSync(join(s.userHome, '.local', 'bin'), { recursive: true })
    writeFileSync(join(s.userHome, '.local', 'bin', 'agy'), '#!/bin/sh\n', { mode: 0o755 })
    await s.installer.install('gemini')
    expect(s.urls).toEqual([])
    expect(s.registry.active.map((p) => p.id)).toEqual(['gemini'])
    expect(s.announced).toHaveLength(1)
  })

  test('installs Claude from its own script and finds the binary in the user local bin without a restart', async () => {
    const s = setup({
      exec: () => {
        mkdirSync(join(s.userHome, '.local', 'bin'), { recursive: true })
        writeFileSync(join(s.userHome, '.local', 'bin', 'claude'), '#!/bin/sh\n', { mode: 0o755 })
        return Promise.resolve({ code: 0, out: 'done' })
      },
    })
    rmSync(join(s.userHome, '.local', 'bin', 'claude'))
    expect(s.registry.installable().map((p) => p.id)).toEqual(['claude', 'gemini', 'codex'])
    await s.installer.install('claude')
    expect(s.urls).toEqual(['https://claude.ai/install.sh'])
    expect(s.registry.installable().map((p) => p.id)).toEqual(['gemini', 'codex'])
    expect(s.announced).toHaveLength(1)
  })

  test('a failed Claude install reports the failure and keeps offering it', async () => {
    const s = setup({ exec: () => Promise.resolve({ code: 1, out: 'no network' }) })
    rmSync(join(s.userHome, '.local', 'bin', 'claude'))
    const failure = await failureOf(s.installer.install('claude'))
    expect(failure.code).toBe('provider_install_failed')
    expect(failure.detail).toContain('no network')
    expect(s.registry.installable().map((p) => p.id)).toEqual(['claude', 'gemini', 'codex'])
    expect(s.announced).toEqual([])
  })
})
