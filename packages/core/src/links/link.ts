import { RpcClient } from '@scherff/protocol'
import type {
  Account,
  AgentToHub,
  InstallableProvider,
  MachineFavorite,
  MemoryStatus,
  OwnAgent,
  ProviderAccount,
  ProviderInfo,
  ToolkitStatus,
  Usage,
} from '@scherff/protocol'
import { DEFAULT_PROVIDER } from '../providers'
import type { ServerConnection } from '../wire/server-conn'

function claudeAccounts(accounts: Account[]): ProviderAccount[] {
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
  ownAgents: OwnAgent[] | undefined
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
    this.ownAgents = conn.hello.ownAgents
  }

  get machineId(): string {
    return this.conn.machine.id
  }

  takeAccounts(msg: Extract<AgentToHub, { type: 'accounts' }>): void {
    this.accounts = claudeAccounts(msg.accounts)
    this.providerAccounts = msg.providerAccounts ?? []
    this.ownAgents = msg.ownAgents ?? this.ownAgents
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
