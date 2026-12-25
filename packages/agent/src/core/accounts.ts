import type { Account, CommandArgs, CommandResult, LoginResult, SessionInfo } from '@scherff/protocol'
import { accountModel, transcriptModel } from '../connections/session-model'
import { AgentFailure } from '../util/failure'
import { keptModel } from './claude-model'
import type { CoreContext } from './context'
import type { AgentAcp } from './deps'

const SWITCH_STOP_TIMEOUT_MS = 15_000

export class AccountService {
  private readonly goneWaiters = new Map<string, Set<() => void>>()

  constructor(private readonly ctx: CoreContext) {}

  list(): Account[] {
    const offered = this.ctx.deps.claudeModels?.offered
    return this.ctx.deps.accounts().map((a) => {
      const out: Account = { id: a.id, isDefault: a.isDefault }
      if (a.email !== undefined) out.email = a.email
      if (a.dir !== undefined) out.dir = a.dir
      if (a.loggedIn === false) out.loggedIn = false
      if (a.label !== undefined) out.label = a.label
      if (a.api !== undefined) {
        const api = this.ctx.deps.connections?.apiOf(a.id)
        if (api !== undefined) out.api = api
      } else if (offered !== undefined && a.loggedIn !== false) out.models = offered
      return out
    })
  }

  changed(): void {
    const providerAccounts = this.ctx.deps.providerAccounts?.()
    this.ctx.send({ type: 'accounts', accounts: this.list(), ...(providerAccounts === undefined ? {} : { providerAccounts }) })
    try {
      this.ctx.deps.onAccountsChanged?.()
    } catch (e) {
      this.ctx.failed(e)
    }
  }

  sessionGone(tag: string): void {
    this.ctx.deps.connections?.sweep()
    const waiters = this.goneWaiters.get(tag)
    if (!waiters) return
    this.goneWaiters.delete(tag)
    waiters.forEach((w) => {
      w()
    })
  }

  async switchTo(args: CommandArgs<'switchAccount'>): Promise<CommandResult<'switchAccount'>> {
    const { deps } = this.ctx
    const find = () => deps.sessions().find((s) => s.sessionId === args.sessionId && s.connected && s.status !== 'ended')
    let live = find()
    const cwd = live?.cwd ?? deps.storedCwd(args.sessionId)
    if (cwd === undefined) throw new AgentFailure('unknown_session', { session: args.sessionId })
    if (live && deps.acp?.owns(live.tag) === true) return this.switchAcp(deps.acp, live, args)
    const translated = await accountModel(deps, args.accountId, () => transcriptModel(deps, args.sessionId, cwd, live?.transcriptPath))
    const model = translated ?? keptModel(deps, args.sessionId)
    live = find()
    if (live) {
      if (!(await deps.launcher.isHosted(live.tag, live.pid))) return { outcome: 'not_hosted' }
      if (live.status !== 'idle') return { outcome: 'busy' }
      const gone = this.waitGone(live.tag)
      try {
        await deps.launcher.stop(live.tag)
      } catch (e) {
        gone.cancel()
        throw e
      }
      await gone.promise
    }
    await deps.launcher.resume(cwd, args.sessionId, args.accountId, undefined, model)
    deps.setAccountForSession(args.sessionId, args.accountId)
    return { outcome: 'switched' }
  }

  private async switchAcp(acp: AgentAcp, live: SessionInfo, args: CommandArgs<'switchAccount'>): Promise<CommandResult<'switchAccount'>> {
    const info = acp.providers().find((p) => p.id === live.provider)
    if (info?.capabilities.accounts !== true) {
      throw new AgentFailure('provider_failed', { provider: info?.label ?? live.provider, machine: this.ctx.deps.name }, 'the provider has no accounts')
    }
    if (live.status !== 'idle') return { outcome: 'busy' }
    await acp.switchAccount(live.provider, live.cwd, args.sessionId, args.accountId)
    return { outcome: 'switched' }
  }

  loginStart(): CommandResult<'loginStart'> {
    const started = this.ctx.deps.logins.startLogin({
      onUrl: (url) => {
        this.ctx.send({ type: 'login', event: { kind: 'url', url } })
        return Promise.resolve()
      },
      onDone: (result: LoginResult) => {
        this.ctx.send({ type: 'login', event: { kind: 'done', result } })
        this.changed()
        return Promise.resolve()
      },
    })
    const key = this.ctx.deps.logins.flowId
    return key === undefined ? { started } : { started, key }
  }

  async loginCancel(args: CommandArgs<'loginCancel'>): Promise<CommandResult<'loginCancel'>> {
    const key = args.key ?? this.ctx.deps.logins.flowId
    return { cancelled: key !== undefined && (await this.ctx.deps.logins.cancelLogin(key)) }
  }

  async remove(args: CommandArgs<'accountRemove'>): Promise<CommandResult<'accountRemove'>> {
    const { deps } = this.ctx
    const inUse = deps.sessions().some((s) => s.account === args.accountId && s.connected && s.status !== 'ended')
    if (inUse || deps.providerLogins?.uses(args.accountId) === true) throw new AgentFailure('account_in_use', { account: args.accountId })
    const result =
      deps.ownsAccount?.(args.accountId) === true && deps.removeProviderAccount !== undefined
        ? await deps.removeProviderAccount(args.accountId)
        : await deps.logins.remove(args.accountId)
    if (result === 'removed') this.changed()
    return { result }
  }

  private waitGone(tag: string): { promise: Promise<void>; cancel(): void } {
    const ms = this.ctx.deps.stopTimeoutMs ?? SWITCH_STOP_TIMEOUT_MS
    let waiter: () => void = () => undefined
    let timer: unknown
    const set = this.goneWaiters.get(tag) ?? new Set<() => void>()
    this.goneWaiters.set(tag, set)
    const cancel = () => {
      this.ctx.clock.clearTimeout(timer)
      set.delete(waiter)
      if (set.size === 0 && this.goneWaiters.get(tag) === set) this.goneWaiters.delete(tag)
    }
    const promise = new Promise<void>((resolve, reject) => {
      waiter = () => {
        this.ctx.clock.clearTimeout(timer)
        resolve()
      }
      set.add(waiter)
      timer = this.ctx.clock.setTimeout(() => {
        cancel()
        reject(new AgentFailure('switch_stop_timeout', { tag, ms }))
      }, ms)
    })
    return { promise, cancel }
  }
}
