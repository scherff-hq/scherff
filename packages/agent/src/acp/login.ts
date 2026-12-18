import { COMMAND_TIMEOUTS_MS } from '@scherff/protocol'
import type { ProviderConfig } from '../config/agent-config'
import { errorText, type Exec } from '../util/exec'
import { AgentFailure } from '../util/failure'
import { within } from '../util/within'
import { onLoginServer } from '../util/login-tmux'
import { DEFAULT_ACCOUNT_ID } from '../accounts/default-account'
import { DEFAULT_TARGET, LoginRun, ORPHAN_MARK, type LoginTarget, type ProviderLoginsOptions } from './login-run'

const PREPARE_BUDGET_MS = COMMAND_TIMEOUTS_MS.providerLogin / 2

export interface LoginRequest {
  accountId?: string | undefined
  add?: true | undefined
}

export class ProviderLogins {
  private readonly runs = new Map<string, LoginRun>()
  private readonly options: ProviderLoginsOptions
  private readonly defaultServer: Exec

  constructor(options: ProviderLoginsOptions) {
    this.defaultServer = options.exec
    this.options = { ...options, exec: onLoginServer(options.exec, options.prefix) }
  }

  has(provider: string): boolean {
    return this.configOf(provider)?.login !== undefined
  }

  uses(accountId: string): boolean {
    return [...this.runs.values()].some((run) => run.accountId === accountId)
  }

  async start(provider: string, request: LoginRequest = {}): Promise<void> {
    const config = this.configOf(provider)
    const login = config?.login
    if (config === undefined || login === undefined) throw new AgentFailure('provider_unknown', { provider })
    const existing = this.runs.get(provider)
    if (existing?.phase === 'starting') await existing.dispose()
    else if (existing !== undefined) {
      existing.resend()
      return
    }
    const target = await this.resolve(config, request)
    const run = new LoginRun(config, login, this.options, target, (ended) => {
      if (this.runs.get(ended.id) === ended) this.runs.delete(ended.id)
    })
    this.runs.set(provider, run)
    try {
      await run.launch()
    } catch (e) {
      await run.dispose()
      throw new AgentFailure('provider_failed', { provider: config.label, machine: this.options.machine }, errorText(e), { cause: e })
    }
  }

  private async resolve(config: ProviderConfig, request: LoginRequest): Promise<LoginTarget> {
    const { accounts, machine, clock } = this.options
    if (request.add !== true && (request.accountId === undefined || request.accountId === DEFAULT_ACCOUNT_ID)) return DEFAULT_TARGET
    const state: { created?: string; abandoned: boolean } = { abandoned: false }
    const discard = async (id: string): Promise<void> => {
      await accounts?.discard(id).catch((err: unknown) => {
        this.options.onError(err)
      })
    }
    const prepare = async (): Promise<LoginTarget> => {
      if (accounts === undefined) throw new Error('accounts are not configured')
      if (request.add === true) {
        const id = await accounts.create(config.id)
        state.created = id
        if (state.abandoned) {
          await discard(id)
          throw new Error('the login was abandoned')
        }
      }
      const accountId = state.created ?? request.accountId ?? DEFAULT_ACCOUNT_ID
      return { accountId, add: request.add === true, env: await accounts.loginEnv(config.id, accountId) }
    }
    const expired = (): Error => new Error(`preparing the account did not finish within ${String(PREPARE_BUDGET_MS)} ms`)
    try {
      return await within(clock, PREPARE_BUDGET_MS, prepare(), expired)
    } catch (e) {
      state.abandoned = true
      if (state.created !== undefined) await discard(state.created)
      throw new AgentFailure('provider_failed', { provider: config.label, machine }, errorText(e), { cause: e })
    }
  }

  resendAll(): void {
    for (const run of this.runs.values()) run.resend()
  }

  submitCode(provider: string, code: string): void {
    this.runs.get(provider)?.submit(code)
  }

  async cleanupOrphans(): Promise<void> {
    await this.sweep(this.options.exec)
    await this.sweep(this.defaultServer)
  }

  private async sweep(exec: Exec): Promise<void> {
    const { options } = this
    const listed = await exec(['tmux', 'list-sessions', '-F', '#{session_name}']).catch((e: unknown) => {
      options.onError(e)
      return { code: 1, out: '' }
    })
    if (listed.code !== 0) return
    const mark = `${options.prefix}${ORPHAN_MARK}`
    for (const name of listed.out.split('\n').map((line) => line.trim())) {
      if (name.startsWith(mark))
        await exec(['tmux', 'kill-session', '-t', `=${name}`]).catch((e: unknown) => {
          options.onError(e)
        })
    }
  }

  async stop(): Promise<void> {
    for (const run of [...this.runs.values()]) await run.dispose()
  }

  private configOf(provider: string): ProviderConfig | undefined {
    return this.options.providers.find((p) => p.id === provider)
  }
}
