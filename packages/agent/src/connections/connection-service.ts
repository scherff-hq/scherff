import { rmSync } from 'node:fs'
import type { AccountApi, CommandArgs } from '@scherff/protocol'
import { accountDir, newAccountId, provisionAccountDir, updateAccounts, writeApiKey } from '../accounts/accounts'
import { loadAgentConfig } from '../config/agent-config'
import { AgentFailure } from '../util/failure'
import { listAnthropicModels } from './anthropic'
import type { ModelMonitor } from './model-monitor'

export interface ConnectionServiceDeps {
  scherffHome: string
  home: string
  fetch: typeof fetch
  models: Pick<ModelMonitor, 'get' | 'seed'>
  newId?: () => string
  onAdded?: () => void
}

export class ConnectionService {
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: ConnectionServiceDeps) {}

  add(args: CommandArgs<'connectionAdd'>): Promise<{ accountId: string }> {
    const run = this.chain.then(() => this.create(args))
    this.chain = run.catch(() => undefined)
    return run
  }

  apiOf(accountId: string): AccountApi | undefined {
    return this.deps.models.get(accountId)
  }

  private async create(args: CommandArgs<'connectionAdd'>): Promise<{ accountId: string }> {
    const { scherffHome } = this.deps
    const wanted = args.label.toLowerCase()
    const taken = loadAgentConfig(scherffHome).accounts.some((a) => a.label?.toLowerCase() === wanted || a.email?.toLowerCase() === wanted)
    if (taken) throw new AgentFailure('connection_name_taken')
    const models = await listAnthropicModels(args.key, { fetch: this.deps.fetch })
    const id = (this.deps.newId ?? newAccountId)()
    try {
      const dir = provisionAccountDir(id, { home: this.deps.home, scherffHome })
      writeApiKey(dir, args.key)
      updateAccounts(scherffHome, (list) => [...list, { id, label: args.label, api: { kind: args.kind } }])
    } catch (e) {
      rmSync(accountDir(id, scherffHome), { recursive: true, force: true })
      throw e
    }
    this.deps.models.seed(id, models)
    this.deps.onAdded?.()
    return { accountId: id }
  }
}
