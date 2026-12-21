import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentState } from '../state/agent-state'
import { scherffHome as defaultHome } from '../config/home'
import type { Clock } from '../util/clock'
import { logError, type Exec } from '../util/exec'
import { onLoginServer } from '../util/login-tmux'
import { DEFAULT_ACCOUNT_ID } from './default-account'
import { accountDir, authLogout, authStatus, listAccounts, markOnboarded, newAccountId, updateAccounts, type Account } from './accounts'
import { LoginFlow, type LoginEvents, type LoginResult } from './login-flow'

export type RemoveResult = 'removed' | 'logout_failed' | 'missing'

export interface AccountManagerDeps {
  exec: Exec
  state: Pick<AgentState, 'forgetAccount'>
  clock?: Clock
  scherffHome?: string
  home?: string
  bin?: string | (() => string)
  path?: string
  tmuxPrefix?: string
  newId?: () => string
  knownIds?: () => string[]
  onError?(e: unknown): void
}

export class AccountManager {
  private flow: LoginFlow | undefined
  private defaultEmail: string | undefined
  private defaultLoggedIn: boolean | undefined
  private readonly removing = new Set<string>()
  private readonly home: string
  private readonly prefix: string
  private readonly tmux: Exec

  constructor(private readonly deps: AccountManagerDeps) {
    this.home = deps.scherffHome ?? defaultHome()
    this.prefix = deps.tmuxPrefix ?? 'scherff-'
    this.tmux = onLoginServer(deps.exec, this.prefix)
  }

  private get bin(): string {
    const { bin } = this.deps
    return typeof bin === 'function' ? bin() : (bin ?? 'claude')
  }

  get busy(): boolean {
    return this.flow !== undefined
  }

  get awaitingCode(): boolean {
    return this.flow?.phase === 'awaiting_code'
  }

  get flowId(): string | undefined {
    return this.flow?.id
  }

  get loginUrl(): string | undefined {
    return this.flow?.phase === 'awaiting_code' ? this.flow.url : undefined
  }

  list(): Account[] {
    let accounts: Account[]
    try {
      accounts = listAccounts({ scherffHome: this.home })
    } catch (e) {
      this.error(e)
      accounts = [{ id: DEFAULT_ACCOUNT_ID, isDefault: true }]
    }
    return accounts.map((a) => {
      if (!a.isDefault) return a
      if (this.defaultEmail) return { ...a, email: this.defaultEmail }
      return this.defaultLoggedIn === false ? { ...a, loggedIn: false } : a
    })
  }

  async refreshDefault(): Promise<void> {
    const status = await authStatus({ id: DEFAULT_ACCOUNT_ID, isDefault: true }, this.deps.exec, this.bin, (message) => {
      this.error(new Error(message))
    })
    this.defaultEmail = status.email
    this.defaultLoggedIn = status.loggedIn
  }

  startLogin(events: LoginEvents): boolean {
    if (this.flow) return false
    const flow = new LoginFlow((this.deps.newId ?? newAccountId)(), this.flowDeps(), events)
    this.flow = flow
    flow.start()
    return true
  }

  async submitCode(text: string): Promise<void> {
    await this.flow?.submitCode(text)
  }

  async cancelLogin(id: string): Promise<boolean> {
    const flow = this.flow
    if (flow?.id !== id) return false
    await flow.finish({ kind: 'cancelled' })
    return true
  }

  async stop(): Promise<void> {
    await this.flow?.finish({ kind: 'failed' })
  }

  async remove(id: string): Promise<RemoveResult> {
    const account = this.list().find((a) => a.id === id && !a.isDefault)
    if (!account || this.removing.has(id)) return 'missing'
    this.removing.add(id)
    try {
      if (account.api === undefined) {
        try {
          await authLogout(account, this.deps.exec, this.bin)
        } catch (e) {
          this.error(e)
          return 'logout_failed'
        }
      }
      rmSync(accountDir(id, this.home), { recursive: true, force: true })
      updateAccounts(this.home, (list) => list.filter((a) => a.id !== id))
      this.deps.state.forgetAccount(id)
      return 'removed'
    } finally {
      this.removing.delete(id)
    }
  }

  async cleanupOrphans(): Promise<void> {
    await this.sweep(this.tmux)
    await this.sweep(this.deps.exec)
    await this.removeOrphanDirs()
  }

  private async sweep(exec: Exec): Promise<void> {
    const listed = await exec(['tmux', 'list-sessions', '-F', '#{session_name}']).catch((e: unknown) => {
      this.error(e)
      return { code: 1, out: '' }
    })
    if (listed.code !== 0) return
    for (const name of listed.out.split('\n').map((l) => l.trim())) {
      if (name.startsWith(`${this.prefix}login-`)) {
        await exec(['tmux', 'kill-session', '-t', name]).catch((e: unknown) => {
          this.error(e)
        })
      }
    }
  }

  repairOnboarding(): void {
    for (const a of this.list()) {
      if (a.isDefault || !a.dir) continue
      try {
        const file = join(a.dir, '.claude.json')
        if (!existsSync(file)) continue
        const own = JSON.parse(readFileSync(file, 'utf8')) as { oauthAccount?: unknown } | null
        if (own && typeof own === 'object' && own.oauthAccount) markOnboarded(a.dir, this.deps.home)
      } catch (e) {
        this.error(e)
      }
    }
  }

  private async removeOrphanDirs(): Promise<void> {
    const root = join(this.home, 'accounts')
    if (!existsSync(root)) return
    let known: Set<string>
    try {
      known = new Set([...listAccounts({ scherffHome: this.home }).map((a) => a.id), ...(this.deps.knownIds?.() ?? [])])
    } catch (e) {
      if (existsSync(join(this.home, 'agent.json'))) this.error(e)
      return
    }
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || known.has(entry.name)) continue
      const dir = join(root, entry.name)
      await authLogout({ id: entry.name, dir, isDefault: false }, this.deps.exec, this.bin).catch((e: unknown) => {
        this.error(e)
      })
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch (e) {
        this.error(e)
      }
    }
  }

  private flowDeps() {
    return {
      exec: this.tmux,
      clock: this.deps.clock,
      scherffHome: this.home,
      home: this.deps.home,
      bin: this.bin,
      path: this.deps.path,
      tmuxPrefix: this.prefix,
      refreshDefault: () => this.refreshDefault(),
      register: (id: string, email: string) => this.register(id, email),
      ended: (flow: LoginFlow) => {
        if (this.flow === flow) this.flow = undefined
      },
      onError: (e: unknown) => {
        this.error(e)
      },
    }
  }

  private register(id: string, email: string): LoginResult {
    const lower = email.toLowerCase()
    if (this.list().some((a) => a.id !== id && a.email?.toLowerCase() === lower)) return { kind: 'duplicate', email }
    try {
      markOnboarded(accountDir(id, this.home), this.deps.home)
    } catch (e) {
      this.error(e)
    }
    updateAccounts(this.home, (list) => [...list.filter((a) => a.id !== id), { id, email }])
    return { kind: 'saved', email }
  }

  private error(e: unknown): void {
    if (this.deps.onError) this.deps.onError(e)
    else logError(this.home, 'accounts', e)
  }
}
