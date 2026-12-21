import type { ProviderAccount } from '@scherff/protocol'
import { UsageMonitor, type UsageMonitorDeps } from '../accounts/usage-monitor'
import type { Account } from '../accounts/accounts'
import type { Usage } from '../accounts/usage-probe'
import type { ProviderAccounts } from '../accounts/provider-accounts'
import type { AcpUsageResult } from '../acp/usage'
import type { ProviderConfig } from '../config/agent-config'
import type { UsageEntry } from '../core/deps'
import type { Clock } from '../util/clock'

const CLAUDE = 'claude'

export interface UsageBoardDeps {
  claude?: (account: Account) => Promise<Usage | undefined>
  claudeAccounts(): Account[]
  providerAccounts: ProviderAccounts
  providers: readonly ProviderConfig[]
  acpProbe(provider: ProviderConfig, account: ProviderAccount, env: Record<string, string>): Promise<AcpUsageResult>
  clock: Clock
  onChange: (entries: UsageEntry[]) => void
  onError: (e: unknown) => void
}

const asAccount = (account: ProviderAccount): Account => ({ id: account.id, isDefault: account.isDefault })

export class UsageBoard {
  private readonly monitors = new Map<string, UsageMonitor>()
  private readonly shared: Pick<UsageMonitorDeps, 'clock' | 'onChange' | 'onError'>

  constructor(private readonly deps: UsageBoardDeps) {
    this.shared = {
      clock: deps.clock,
      onChange: () => {
        deps.onChange(this.entries())
      },
      onError: deps.onError,
    }
    if (deps.claude) this.monitors.set(CLAUDE, new UsageMonitor({ ...this.shared, probe: deps.claude }))
    for (const provider of this.acp()) this.monitorOf(provider)
  }

  refresh(force = false): void {
    this.monitors.get(CLAUDE)?.refresh(this.subscriptions(), force)
    for (const provider of this.acp()) this.monitorOf(provider).refresh(this.accountsOf(provider).map(asAccount), force)
  }

  get(provider: string, accountId: string): Usage | undefined {
    return this.monitors.get(provider)?.get(accountId)
  }

  private missing(provider: string, accountId: string): boolean {
    return this.monitors.get(provider)?.missing(accountId) ?? false
  }

  entries(): UsageEntry[] {
    const out: UsageEntry[] = []
    if (this.monitors.has(CLAUDE)) {
      for (const account of this.subscriptions()) out.push(this.entry(undefined, account.id))
    }
    for (const provider of this.acp()) {
      for (const account of this.accountsOf(provider)) out.push(this.entry(provider.id, account.id))
    }
    return out
  }

  async settled(): Promise<void> {
    await Promise.all([...this.monitors.values()].map((m) => m.settled()))
  }

  private subscriptions(): Account[] {
    return this.deps.claudeAccounts().filter((a) => a.api === undefined)
  }

  private acp(): ProviderConfig[] {
    return this.deps.providers.filter((p) => p.usage !== undefined)
  }

  private monitorOf(provider: ProviderConfig): UsageMonitor {
    let monitor = this.monitors.get(provider.id)
    if (monitor === undefined) {
      monitor = new UsageMonitor({ ...this.shared, probe: (account) => this.probeAcp(provider, account) })
      this.monitors.set(provider.id, monitor)
    }
    return monitor
  }

  private entry(provider: string | undefined, accountId: string): UsageEntry {
    const usage = this.get(provider ?? CLAUDE, accountId)
    return {
      ...(provider === undefined ? {} : { provider }),
      accountId,
      ...(usage === undefined ? {} : { usage }),
      ...(this.missing(provider ?? CLAUDE, accountId) ? { missing: true as const } : {}),
    }
  }

  private accountsOf(provider: ProviderConfig): ProviderAccount[] {
    return this.deps.providerAccounts.list().filter((a) => a.provider === provider.id)
  }

  private async probeAcp(provider: ProviderConfig, account: Account): Promise<Usage | undefined> {
    const listed = this.accountsOf(provider).find((a) => a.id === account.id)
    if (listed === undefined) return undefined
    const env = await this.deps.providerAccounts.env(provider.id, account.id)
    const result = await this.deps.acpProbe(provider, listed, env)
    this.deps.providerAccounts.setLoggedIn(provider.id, account.id, result.loggedIn)
    return result.loggedIn ? result.usage : undefined
  }
}
