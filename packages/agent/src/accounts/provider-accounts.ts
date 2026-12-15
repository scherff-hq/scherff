import type { ProviderAccount } from '@scherff/protocol'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { loadAgentConfig, type AccountEntry, type ProviderConfig } from '../config/agent-config'
import type { Exec } from '../util/exec'
import { accountDir, listAccounts, newAccountId, updateAccounts } from './accounts'
import { DEFAULT_ACCOUNT_ID } from './default-account'
import { resolveEnvFrom } from './env-from'
import { accountHome, Keychain } from './keychain'
import { syncMirror } from './mirror'

export interface ProviderAccountsDeps {
  home: string
  providers: readonly ProviderConfig[]
  onChange(): void
  onError(e: unknown): void
  userHome?: string
  security?: Exec
  exec?: Exec
  platform?: NodeJS.Platform
  newId?: () => string
  forget?: (accountId: string) => void
}

const ID_ATTEMPTS = 20

type IsolatedConfig = NonNullable<ProviderConfig['accounts']>

const entriesOf = (home: string): AccountEntry[] => (existsSync(join(home, 'agent.json')) ? loadAgentConfig(home).accounts : [])

const keyOf = (provider: string, accountId: string): string => `${provider}\u0000${accountId}`

export class ProviderAccounts {
  private readonly loggedIn = new Map<string, boolean>()
  private readonly locks = new Map<string, Promise<unknown>>()
  private readonly pending = new Map<string, string>()

  constructor(private readonly deps: ProviderAccountsDeps) {}

  list(): ProviderAccount[] {
    const { providers, home } = this.deps
    const entries = entriesOf(home)
    return providers
      .filter((p) => p.login !== undefined || p.usage !== undefined)
      .flatMap((p) => {
        const configured = p.accounts === undefined ? [] : entries.filter((e) => e.provider === p.id && e.id !== DEFAULT_ACCOUNT_ID).map((e) => e.id)
        return [DEFAULT_ACCOUNT_ID, ...configured].map((id) => this.row(p.id, id, entries))
      })
  }

  find(accountId: string): { provider: string; account: ProviderAccount } | undefined {
    if (accountId === DEFAULT_ACCOUNT_ID) return undefined
    const entries = entriesOf(this.deps.home)
    for (const p of this.deps.providers) {
      if (p.accounts === undefined || !entries.some((e) => e.provider === p.id && e.id === accountId)) continue
      return { provider: p.id, account: this.row(p.id, accountId, entries) }
    }
    return undefined
  }

  ids(): string[] {
    const configured = entriesOf(this.deps.home)
      .filter((e) => e.provider !== undefined && e.provider !== 'claude' && e.id !== DEFAULT_ACCOUNT_ID)
      .map((e) => e.id)
    return [...configured, ...this.pending.keys()]
  }

  async create(provider: string): Promise<string> {
    const config = this.isolated(provider)
    const id = this.freshId()
    this.pending.set(id, provider)
    return await this.locked(id, async () => {
      const root = accountDir(id, this.deps.home)
      try {
        mkdirSync(root, { recursive: true, mode: 0o700 })
        syncMirror(this.userHome(), accountHome(root), config)
        await this.keychain(config).create(root)
        return id
      } catch (e) {
        this.pending.delete(id)
        rmSync(root, { recursive: true, force: true })
        throw e
      }
    })
  }

  register(provider: string, id: string, email: string): 'saved' | 'duplicate' {
    if (this.duplicate(provider, id, email)) return 'duplicate'
    updateAccounts(this.deps.home, (list) => [...list.filter((e) => !(e.provider === provider && e.id === id)), { id, provider, email }])
    this.pending.delete(id)
    this.loggedIn.set(keyOf(provider, id), true)
    this.deps.onChange()
    return 'saved'
  }

  discard(id: string): Promise<void> {
    return this.locked(id, () => {
      this.pending.delete(id)
      rmSync(accountDir(id, this.deps.home), { recursive: true, force: true })
      return Promise.resolve()
    })
  }

  remove(id: string): Promise<'removed' | 'missing'> {
    return this.locked(id, () => {
      const found = this.find(id)
      if (found === undefined) return Promise.resolve('missing' as const)
      rmSync(accountDir(id, this.deps.home), { recursive: true, force: true })
      updateAccounts(this.deps.home, (list) => list.filter((e) => !(e.provider === found.provider && e.id === id)))
      this.loggedIn.delete(keyOf(found.provider, id))
      this.deps.forget?.(id)
      this.deps.onChange()
      return Promise.resolve('removed' as const)
    })
  }

  async env(provider: string, accountId: string): Promise<Record<string, string>> {
    const home = await this.loginEnv(provider, accountId)
    if (accountId === DEFAULT_ACCOUNT_ID) return home
    const { envFrom, envFromBestEffort, envFromTimeoutMs } = this.isolated(provider)
    return { ...home, ...(await resolveEnvFrom(envFrom, this.exec(), envFromTimeoutMs, envFromBestEffort)) }
  }

  async loginEnv(provider: string, accountId: string): Promise<Record<string, string>> {
    if (accountId === DEFAULT_ACCOUNT_ID) return {}
    if ((this.find(accountId)?.provider ?? this.pending.get(accountId)) !== provider) throw new Error(`unknown account ${accountId} for provider ${provider}`)
    const config = this.isolated(provider)
    const root = accountDir(accountId, this.deps.home)
    syncMirror(this.userHome(), accountHome(root), config)
    await this.keychain(config).unlock(root)
    return { HOME: accountHome(root) }
  }

  setLoggedIn(provider: string, accountId: string, loggedIn: boolean): void {
    const key = keyOf(provider, accountId)
    if (this.loggedIn.get(key) === loggedIn) return
    this.loggedIn.set(key, loggedIn)
    this.deps.onChange()
  }

  saveEmail(provider: string, accountId: string, email: string): 'saved' | 'duplicate' | 'gone' {
    const entries = entriesOf(this.deps.home)
    const known = entries.find((e) => e.provider === provider && e.id === accountId)
    if (accountId !== DEFAULT_ACCOUNT_ID && known === undefined && this.pending.get(accountId) !== provider) {
      this.deps.onError(new Error(`account ${accountId} of ${provider} is gone, its e-mail was not saved`))
      return 'gone'
    }
    if (this.duplicate(provider, accountId, email, entries)) {
      this.deps.onError(new Error(`another ${provider} account already uses the e-mail of account ${accountId}, it was not saved`))
      return 'duplicate'
    }
    const state = this.loggedIn.get(keyOf(provider, accountId))
    if (known?.email === email && state === true) return 'saved'
    if (known?.email !== email) {
      updateAccounts(this.deps.home, (list) => [...list.filter((e) => !(e.provider === provider && e.id === accountId)), { id: accountId, provider, email }])
    }
    this.loggedIn.set(keyOf(provider, accountId), true)
    this.deps.onChange()
    return 'saved'
  }

  private duplicate(provider: string, id: string, email: string, entries: AccountEntry[] = entriesOf(this.deps.home)): boolean {
    const lower = email.toLowerCase()
    return entries.some((e) => e.provider === provider && e.id !== id && e.email?.toLowerCase() === lower)
  }

  private row(provider: string, id: string, entries: AccountEntry[]): ProviderAccount {
    const account: ProviderAccount = { provider, id, isDefault: id === DEFAULT_ACCOUNT_ID }
    const email = entries.find((e) => e.provider === provider && e.id === id)?.email
    if (email !== undefined) account.email = email
    const state = this.loggedIn.get(keyOf(provider, id))
    if (state !== undefined) account.loggedIn = state
    return account
  }

  private isolated(provider: string): IsolatedConfig {
    const config = this.deps.providers.find((p) => p.id === provider)?.accounts
    if (config === undefined) throw new Error(`provider ${provider} has no accounts block`)
    return config
  }

  private freshId(): string {
    const taken = new Set([...listAccounts({ scherffHome: this.deps.home }).map((a) => a.id), ...this.ids()])
    for (let attempt = 0; attempt < ID_ATTEMPTS; attempt++) {
      const id = (this.deps.newId ?? newAccountId)()
      if (!taken.has(id) && !existsSync(accountDir(id, this.deps.home))) return id
    }
    throw new Error('no free account id')
  }

  private userHome(): string {
    if (this.deps.userHome === undefined) throw new Error('user home is not configured')
    return this.deps.userHome
  }

  private exec(): Exec {
    if (this.deps.exec === undefined) throw new Error('exec is not configured')
    return this.deps.exec
  }

  private keychain(config: IsolatedConfig): Keychain {
    if (this.deps.security === undefined) throw new Error('security is not configured')
    return new Keychain({
      security: this.deps.security,
      realHome: this.userHome(),
      timeoutMs: config.keychainTimeoutMs,
      platform: this.deps.platform ?? process.platform,
    })
  }

  private locked<T>(id: string, work: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(id) ?? Promise.resolve()).then(work, work)
    const tail = run.catch(() => undefined)
    this.locks.set(id, tail)
    void tail.then(() => {
      if (this.locks.get(id) === tail) this.locks.delete(id)
    })
    return run
  }
}
