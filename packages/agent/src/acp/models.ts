import { CONNECTION_MODEL_LABEL_MAX, CONNECTION_MODELS_MAX, providerModelSchema } from '@scherff/protocol'
import type { ProviderAccount, ProviderModel } from '@scherff/protocol'
import { withEnv } from '../accounts/accounts'
import type { ProviderConfig } from '../config/agent-config'
import type { Clock } from '../util/clock'
import type { Exec } from '../util/exec'

const RELOAD_MS = 24 * 60 * 60 * 1000
const RETRY_MS = 10 * 60 * 1000

export function readModels(rows: readonly { id: string; label: string }[]): ProviderModel[] {
  return rows
    .flatMap(({ id, label }) => {
      const parsed = providerModelSchema.safeParse({ id, label: label.slice(0, CONNECTION_MODEL_LABEL_MAX) })
      return parsed.success ? [parsed.data] : []
    })
    .slice(0, CONNECTION_MODELS_MAX)
}

export function parseModels(out: string): ProviderModel[] {
  return readModels(
    out.split(/\r?\n/).flatMap((line) => {
      const at = line.indexOf('\t')
      return at < 0 ? [] : [{ id: line.slice(0, at), label: line.slice(at + 1).trim() }]
    }),
  )
}

export interface AcpModelsDeps {
  providers: readonly ProviderConfig[]
  accounts(): ProviderAccount[]
  env(provider: string, accountId: string): Promise<Record<string, string>>
  exec: Exec
  clock: Clock
  onChange(): void
}

const keyOf = (provider: string, accountId: string): string => `${provider}\u0000${accountId}`

export class AcpModels {
  private readonly lists = new Map<string, ProviderModel[]>()
  private readonly due = new Map<string, number>()

  constructor(private readonly deps: AcpModelsDeps) {}

  attach(accounts: ProviderAccount[]): ProviderAccount[] {
    return accounts.map((account) => {
      const models = this.lists.get(keyOf(account.provider, account.id))
      return models === undefined || account.loggedIn === false ? account : { ...account, models }
    })
  }

  learn(provider: string, accountId: string, models: ProviderModel[]): void {
    const key = keyOf(provider, accountId)
    if (models.length === 0 || JSON.stringify(this.lists.get(key)) === JSON.stringify(models)) return
    this.lists.set(key, models)
    this.deps.onChange()
  }

  forget(provider: string, accountId: string): void {
    const key = keyOf(provider, accountId)
    this.lists.delete(key)
    this.due.delete(key)
  }

  async refresh(): Promise<void> {
    const now = this.deps.clock.now()
    const waiting = this.deps.accounts().flatMap((account) => {
      const models = this.deps.providers.find((p) => p.id === account.provider)?.models
      const due = this.due.get(keyOf(account.provider, account.id)) ?? 0
      return models === undefined || account.loggedIn !== true || due > now ? [] : [{ account, models }]
    })
    for (const { account } of waiting) this.due.set(keyOf(account.provider, account.id), now + RETRY_MS)
    const results = await Promise.allSettled(waiting.map(({ account, models }) => this.load(account, models)))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed !== undefined) throw failed.reason
  }

  private async load(account: ProviderAccount, { cmd, timeoutMs }: NonNullable<ProviderConfig['models']>): Promise<void> {
    const env = await this.deps.env(account.provider, account.id)
    const result = await this.deps.exec(cmd, { env: withEnv({ ...process.env, ...env }, { SCHERFF_TAG: undefined }), timeoutMs })
    if (result.code !== 0) throw new Error(`models command of ${account.provider} exited ${String(result.code)}`)
    this.due.set(keyOf(account.provider, account.id), this.deps.clock.now() + RELOAD_MS)
    this.learn(account.provider, account.id, parseModels(result.out))
  }
}
