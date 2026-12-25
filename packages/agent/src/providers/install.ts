import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Exec } from '../util/exec'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import { maskSecrets } from '../util/text'
import { KNOWN_PROVIDERS, type KnownProvider, type ProviderPackage } from './catalog'
import type { ProviderRegistry } from './registry'

export const PROVIDER_DOWNLOAD_TIMEOUT_MS = 60_000
export const PROVIDER_INSTALL_TIMEOUT_MS = 300_000

const MAX_REASON = 300
const LOCK = 'bun.lock'
const PACKAGE_FILES = ['package.json', LOCK]

interface Download {
  ok: boolean
  status: number
  text(): Promise<string>
}

export type ScriptFetch = (url: string, init: { signal: AbortSignal }) => Promise<Download>

export interface ProviderInstallerOptions {
  registry: ProviderRegistry
  home: string
  userHome: string
  machine: string
  exec: Exec
  fetch: ScriptFetch
  newId: () => string
  announce: () => void
}

const reasonOf = (text: string): string =>
  maskSecrets(
    text
      .trim()
      .split('\n')
      .filter((line) => line.trim() !== '')
      .pop() ?? '',
  ).slice(0, MAX_REASON)

export class ProviderInstaller {
  private readonly runs = new Map<string, Promise<void>>()

  constructor(private readonly options: ProviderInstallerOptions) {}

  install(id: string): Promise<void> {
    const running = this.runs.get(id)
    if (running !== undefined) return running
    const run = this.run(id).finally(() => {
      this.runs.delete(id)
    })
    this.runs.set(id, run)
    return run
  }

  async refresh(): Promise<void> {
    for (const known of KNOWN_PROVIDERS) {
      const dir = this.options.registry.packageDir(known.id)
      if (known.package === undefined || dir === undefined || !existsSync(join(dir, known.package.entry))) continue
      const [installed, wanted] = [join(dir, LOCK), join(known.package.source, LOCK)].map((file) => (existsSync(file) ? readFileSync(file, 'utf8') : ''))
      if (installed !== wanted) await this.unpack(known, known.package, dir)
    }
  }

  private async run(id: string): Promise<void> {
    const { registry, announce, machine } = this.options
    const known = KNOWN_PROVIDERS.find((p) => p.id === id)
    if (known === undefined) throw new AgentFailure('provider_not_installable', { provider: id, machine })
    if (!registry.activate(id)) {
      await this.fetch(known)
      if (!registry.activate(id)) throw this.failed(known, `${known.binary} was not found after the install`)
    }
    announce()
  }

  private async fetch(known: KnownProvider): Promise<void> {
    const dir = this.options.registry.packageDir(known.id)
    if (known.package !== undefined && dir !== undefined) await this.unpack(known, known.package, dir)
    else if (known.installUrl !== undefined) await this.script(known, known.installUrl)
    else throw this.failed(known, 'no install source')
  }

  private async unpack(known: KnownProvider, { source, entry }: ProviderPackage, dir: string): Promise<void> {
    const { exec, newId } = this.options
    const fresh = `${dir}.${newId()}`
    const old = `${fresh}.old`
    try {
      mkdirSync(fresh, { recursive: true, mode: 0o700 })
      for (const name of PACKAGE_FILES) copyFileSync(join(source, name), join(fresh, name))
      const result = await exec([process.execPath, 'install', '--cwd', fresh, '--frozen-lockfile', '--ignore-scripts'], {
        timeoutMs: PROVIDER_INSTALL_TIMEOUT_MS,
      })
      if (result.code !== 0) throw this.failed(known, reasonOf(result.out) || `exit ${String(result.code)}`)
      if (!existsSync(join(fresh, entry))) throw this.failed(known, `${known.binary} was not found after the install`)
      if (existsSync(dir)) renameSync(dir, old)
      renameSync(fresh, dir)
    } catch (e) {
      if (!existsSync(dir) && existsSync(old)) renameSync(old, dir)
      throw e
    } finally {
      for (const left of [fresh, old]) rmSync(left, { recursive: true, force: true })
    }
  }

  private async script(known: KnownProvider, url: string): Promise<void> {
    const { home, userHome, exec, newId } = this.options
    const text = await this.download(known, url)
    const dir = join(home, 'install')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, `${known.id}-${newId()}.sh`)
    try {
      writeFileSync(file, text, { mode: 0o700 })
      const result = await exec(['bash', file], { timeoutMs: PROVIDER_INSTALL_TIMEOUT_MS, env: { ...process.env, HOME: userHome } })
      if (result.code !== 0) throw this.failed(known, reasonOf(result.out) || `exit ${String(result.code)}`)
    } finally {
      rmSync(file, { force: true })
    }
  }

  private async download(known: KnownProvider, url: string): Promise<string> {
    try {
      const response = await this.options.fetch(url, { signal: AbortSignal.timeout(PROVIDER_DOWNLOAD_TIMEOUT_MS) })
      if (!response.ok) throw new Error(`download answered ${String(response.status)}`)
      return await response.text()
    } catch (e) {
      throw this.failed(known, errorText(e))
    }
  }

  private failed(known: KnownProvider, reason: string): AgentFailure {
    return new AgentFailure('provider_install_failed', { provider: known.label, machine: this.options.machine }, maskSecrets(reason).slice(0, MAX_REASON))
  }
}
