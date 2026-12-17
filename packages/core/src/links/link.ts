import { RpcClient } from '@scherff/protocol'
import type { Account, InstallableProvider, MachineFavorite, MemoryStatus, ProviderAccount, ProviderInfo, ToolkitStatus, Usage } from '@scherff/protocol'
import { DEFAULT_PROVIDER } from '../providers'
import type { ServerConnection } from '../wire/server-conn'

export function claudeAccounts(accounts: Account[]): ProviderAccount[] {
  return accounts.map((a) => ({ ...a, provider: DEFAULT_PROVIDER }))
}

export class Link {
  readonly rpc: RpcClient
  accounts: ProviderAccount[]
  usage = new Map<string, Usage | undefined>()
  usageMissing = new Set<string>()
  providerAccounts: ProviderAccount[]
  providerUsage = new Map<string, Map<string, Usage | undefined>>()
  favorites: MachineFavorite[]
  providers: ProviderInfo[]
  installable: InstallableProvider[]
  memory: MemoryStatus | undefined
  toolkit: ToolkitStatus | undefined
  private unsubscribe: (() => void)[] = []

  constructor(
    readonly conn: ServerConnection,
    rpcTimeoutMs: number | undefined,
  ) {
    this.rpc = new RpcClient(conn, rpcTimeoutMs === undefined ? {} : { timeoutMs: rpcTimeoutMs })
    this.accounts = claudeAccounts(conn.hello.accounts)
    this.providerAccounts = conn.hello.providerAccounts ?? []
    this.favorites = conn.hello.favorites
    this.providers = conn.hello.providers
    this.installable = conn.hello.installable ?? []
  }

  get machineId(): string {
    return this.conn.machine.id
  }

  track(...unsubscribe: (() => void)[]): void {
    this.unsubscribe.push(...unsubscribe)
  }

  dispose(): void {
    for (const u of this.unsubscribe) u()
    this.unsubscribe = []
    this.rpc.dispose()
  }
}
