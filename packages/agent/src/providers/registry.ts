import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { InstallableProvider } from '@scherff/protocol'
import type { ProviderConfig } from '../config/agent-config'
import { realClaudeBin } from '../accounts/accounts'
import { KNOWN_PROVIDERS, type KnownProvider } from './catalog'
import { findBinary } from './find-binary'

export { findBinary }

export interface ProviderRegistryOptions {
  configured: readonly ProviderConfig[]
  userHome: string
  home?: string | undefined
  sessionPath?: string | undefined
  envPath?: string | undefined
}

export class ProviderRegistry {
  readonly active: ProviderConfig[]

  constructor(private readonly options: ProviderRegistryOptions) {
    this.active = [...options.configured]
    for (const known of KNOWN_PROVIDERS) this.activate(known.id)
  }

  installable(): InstallableProvider[] {
    return KNOWN_PROVIDERS.filter((known) => !this.isActive(known)).map(({ id, label }) => ({ id, label }))
  }

  activate(id: string): boolean {
    const known = KNOWN_PROVIDERS.find((p) => p.id === id)
    if (known === undefined) return false
    if (this.isActive(known)) return true
    const binary = this.locate(known)
    if (binary === undefined || known.define === undefined) return false
    this.active.push(known.define(binary, findBinary('gh', this.options)))
    return true
  }

  packageDir(id: string): string | undefined {
    return this.options.home === undefined ? undefined : join(this.options.home, 'providers', id)
  }

  put(config: ProviderConfig): void {
    this.drop(config.id)
    this.active.push(config)
  }

  drop(id: string): void {
    const at = this.active.findIndex((p) => p.id === id)
    if (at !== -1) this.active.splice(at, 1)
  }

  private locate(known: KnownProvider): string | undefined {
    if (known.package === undefined) return findBinary(known.binary, this.options)
    const dir = this.packageDir(known.id)
    if (dir === undefined) return undefined
    const entry = join(dir, known.package.entry)
    return existsSync(entry) ? entry : undefined
  }

  private isActive(known: KnownProvider): boolean {
    if (known.define === undefined) return this.hasClaude()
    return this.active.some((p) => p.id === known.id)
  }

  private hasClaude(): boolean {
    try {
      if (this.options.home !== undefined) return realClaudeBin(this.options.home) !== ''
    } catch {
      return findBinary('claude', this.options) !== undefined
    }
    return findBinary('claude', this.options) !== undefined
  }
}
