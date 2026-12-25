import { LOGIN_EMAIL_MAX, LOGIN_REASON_MAX, LOGIN_URL_MAX } from '@scherff/protocol'
import type { AgentToHub, LoginFailureCode } from '@scherff/protocol'
import type { ProviderConfig, ProviderLogin } from '../config/agent-config'
import { DEFAULT_ACCOUNT_ID } from '../accounts/default-account'
import type { Clock } from '../util/clock'
import type { Exec } from '../util/exec'

const PANE_COLUMNS = 400
const PANE_ROWS = 50
const MASK = '…'

type Phase = 'starting' | 'awaiting_code' | 'submitted' | 'done'

export interface ProviderLoginsOptions {
  providers: readonly ProviderConfig[]
  exec: Exec
  clock: Clock
  prefix: string
  home: string
  path?: string | undefined
  machine: string
  pollMs: number
  send(msg: AgentToHub): boolean
  onError(e: unknown): void
  loggedIn?(provider: string, accountId: string, email: string | undefined): void
  accounts?: LoginAccounts
}

export interface LoginAccounts {
  create: (provider: string) => Promise<string>
  register: (provider: string, id: string, email: string) => 'saved' | 'duplicate'
  discard: (id: string) => Promise<void>
  loginEnv: (provider: string, accountId: string) => Promise<Record<string, string>>
}

export interface LoginTarget {
  accountId: string
  add: boolean
  env: Record<string, string>
}

export const DEFAULT_TARGET: LoginTarget = { accountId: DEFAULT_ACCOUNT_ID, add: false, env: {} }

interface Settled {
  ok: boolean
  email?: string | undefined
  accountId?: string
  code?: LoginFailureCode
  reason?: string
}

const NO_EMAIL_REASON = 'the login finished but no e-mail address was found'

export const ORPHAN_MARK = 'plogin-'

const loginSession = (prefix: string, provider: string): string => `${prefix}${ORPHAN_MARK}${provider}`

const DEAD_PANE = 'Pane is dead ('

const lastLine = (screen: string): string | undefined =>
  screen
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
    .at(-1)

export class LoginRun {
  phase: Phase = 'starting'
  private code: string | undefined
  private secret: string | undefined
  private typed = false
  private prompt: Extract<AgentToHub, { type: 'loginPrompt' }> | undefined
  private screen = ''
  private timer: unknown
  private first: unknown
  private answered: string | undefined
  private poll: unknown
  private readonly session: string
  private readonly target: string

  constructor(
    private readonly provider: ProviderConfig,
    private readonly login: ProviderLogin,
    private readonly options: ProviderLoginsOptions,
    private readonly account: LoginTarget,
    private readonly ended: (run: LoginRun) => void,
  ) {
    this.session = loginSession(options.prefix, provider.id)
    this.target = `=${this.session}:`
  }

  get id(): string {
    return this.provider.id
  }

  get accountId(): string {
    return this.account.accountId
  }

  async launch(): Promise<void> {
    const { options, login } = this
    const path = options.path === undefined ? [] : ['-e', `PATH=${options.path}`]
    const env = Object.entries({ ...login.env, ...this.account.env }).flatMap(([key, value]) => ['-e', `${key}=${value}`])
    const created = await options.exec([
      'tmux',
      'new-session',
      '-d',
      '-x',
      String(PANE_COLUMNS),
      '-y',
      String(PANE_ROWS),
      '-s',
      this.session,
      '-c',
      this.account.env.HOME ?? options.home,
      ...path,
      ...env,
      ...login.cmd,
    ])
    if (created.code !== 0) throw new Error('tmux new-session failed for the provider login')
    const kept = await options.exec(['tmux', 'set-option', '-t', this.target, 'remain-on-exit', 'on'])
    if (kept.code !== 0) throw new Error('tmux set-option failed for the provider login')
    this.timer = options.clock.setTimeout(() => {
      void this.finish(false)
    }, login.timeoutMs)
    this.first = options.clock.setTimeout(() => {
      this.first = undefined
      void this.finish(false)
    }, login.firstScreenTimeoutMs)
    this.later(0)
  }

  resend(): void {
    const shown = this.phase === 'awaiting_code' || (this.phase === 'submitted' && this.prompt?.userCode !== undefined)
    if (shown && this.prompt !== undefined) this.options.send(this.prompt)
  }

  submit(code: string): void {
    if (this.phase !== 'awaiting_code') return
    this.code = code
    this.secret = code
    this.phase = 'submitted'
  }

  async dispose(): Promise<void> {
    if (this.phase === 'done') return
    this.phase = 'done'
    this.clear()
    this.ended(this)
    await this.kill()
    await this.drop()
  }

  private async drop(): Promise<void> {
    if (this.account.add)
      await this.options.accounts?.discard(this.account.accountId).catch((e: unknown) => {
        this.options.onError(e)
      })
  }

  private clear(): void {
    const { clock } = this.options
    if (this.timer !== undefined) clock.clearTimeout(this.timer)
    this.settle()
    if (this.poll !== undefined) clock.clearTimeout(this.poll)
    this.timer = undefined
    this.poll = undefined
  }

  private settle(): void {
    if (this.first !== undefined) this.options.clock.clearTimeout(this.first)
    this.first = undefined
  }

  private async kill(): Promise<void> {
    await this.options.exec(['tmux', 'kill-session', '-t', `=${this.session}`]).catch((e: unknown) => {
      this.options.onError(e)
    })
  }

  private async finish(ok: boolean, reason?: string, code?: LoginFailureCode): Promise<void> {
    if (this.phase === 'done') return
    this.phase = 'done'
    this.clear()
    this.ended(this)
    await this.kill()
    const settled = await this.outcome(ok, ok ? this.email() : undefined)
    const failure = settled.code ?? code
    const clean = settled.ok ? undefined : this.scrub(settled.reason ?? reason ?? lastLine(this.screen))
    this.code = undefined
    this.secret = undefined
    const base = {
      type: 'loginResult' as const,
      provider: this.provider.id,
      ok: settled.ok,
      ...(settled.email === undefined ? {} : { email: settled.email }),
      ...(settled.accountId === undefined ? {} : { accountId: settled.accountId }),
    }
    if (failure !== undefined) this.options.send({ ...base, code: failure })
    else this.options.send(clean === undefined || clean === '' ? base : { ...base, reason: Array.from(clean).slice(0, LOGIN_REASON_MAX).join('') })
  }

  private async outcome(ok: boolean, email: string | undefined): Promise<Settled> {
    const { accountId, add } = this.account
    const { accounts } = this.options
    const named = accountId === DEFAULT_ACCOUNT_ID ? {} : { accountId }
    if (!add) {
      if (ok) this.options.loggedIn?.(this.provider.id, accountId, email)
      return { ok, email, ...named }
    }
    if (!ok) {
      await this.drop()
      return { ok }
    }
    if (email === undefined || accounts === undefined) {
      await this.drop()
      return { ok: false, reason: NO_EMAIL_REASON }
    }
    if (accounts.register(this.provider.id, accountId, email) === 'duplicate') {
      await this.drop()
      return { ok: false, code: 'duplicate', email }
    }
    this.options.loggedIn?.(this.provider.id, accountId, email)
    return { ok: true, email, accountId }
  }

  private email(): string | undefined {
    const pattern = this.login.emailPattern
    if (pattern === undefined) return undefined
    const found = new RegExp(pattern, 'm').exec(this.screen)?.[1]?.trim()
    return found === undefined || found === '' || found.length > LOGIN_EMAIL_MAX ? undefined : found
  }

  private scrub(text: string | undefined): string | undefined {
    if (text === undefined || this.secret === undefined) return text
    return text.split(this.secret).join(MASK)
  }

  private later(ms: number): void {
    if (this.phase === 'done') return
    this.poll = this.options.clock.setTimeout(() => {
      this.poll = undefined
      this.step().catch((e: unknown) => {
        this.options.onError(e)
        void this.finish(false)
      })
    }, ms)
  }

  private finished(): boolean {
    return this.phase === 'done'
  }

  private async capture(exited: boolean): Promise<string | undefined> {
    const history = exited ? ['-S', String(-PANE_ROWS)] : []
    const pane = await this.options.exec(['tmux', 'capture-pane', '-p', '-J', ...history, '-t', this.target])
    if (pane.code !== 0) return undefined
    return pane.out
      .split('\n')
      .filter((line) => !line.startsWith(DEAD_PANE))
      .join('\n')
  }

  private async exited(): Promise<boolean> {
    const pane = await this.options.exec(['tmux', 'display-message', '-p', '-t', this.target, '#{pane_dead}'])
    return pane.code !== 0 || pane.out.trim() === '1'
  }

  private async step(): Promise<void> {
    if (this.phase === 'done') return
    const exited = await this.exited()
    const screen = await this.capture(exited)
    if (this.finished()) return
    if (screen === undefined) return this.finish(false)
    this.screen = screen
    if (this.phase === 'starting') await this.findUrl(screen)
    else if (this.phase === 'submitted') await this.drive(screen)
    if (exited) return this.finish(false)
    this.later(this.options.pollMs)
  }

  private async findUrl(screen: string): Promise<void> {
    const match = new RegExp(this.login.urlPattern).exec(screen)
    if (match === null) return this.answer(screen)
    const userCode = this.userCode(screen)
    if (userCode === undefined && this.login.userCodePattern !== undefined) return
    this.settle()
    const url = match[1] ?? match[0]
    if (url.length > LOGIN_URL_MAX) return this.finish(false, undefined, 'link_too_long')
    this.phase = userCode === undefined ? 'awaiting_code' : 'submitted'
    this.prompt = { type: 'loginPrompt', provider: this.provider.id, url, ...(userCode === undefined ? {} : { userCode }) }
    this.options.send(this.prompt)
  }

  private userCode(screen: string): string | undefined {
    const { userCodePattern } = this.login
    const match = userCodePattern === undefined ? null : new RegExp(userCodePattern).exec(screen)
    return match === null ? undefined : (match[1] ?? match[0])
  }

  private async answer(screen: string): Promise<void> {
    const hit = this.login.answers.find((answer) => new RegExp(answer.pattern).test(screen))
    if (hit === undefined) {
      this.answered = undefined
      return
    }
    this.settle()
    if (screen === this.answered) return
    this.answered = screen
    for (const key of hit.keys) {
      const sent = await this.options.exec(['tmux', 'send-keys', '-t', this.target, key])
      if (sent.code !== 0) throw new Error('tmux send-keys failed for the provider login')
    }
  }

  private async drive(screen: string): Promise<void> {
    const { codePrompt } = this.login
    if (codePrompt !== undefined && !this.typed) {
      if (this.code !== undefined && new RegExp(codePrompt).test(screen)) await this.type(this.code)
      return
    }
    if (new RegExp(this.login.successPattern).test(screen)) return this.finish(true)
    const failed = new RegExp(this.login.failPattern).exec(screen)
    if (failed !== null) return this.finish(false, lastLine(failed[0]))
  }

  private async type(code: string): Promise<void> {
    this.typed = true
    this.code = undefined
    const sent = await this.options.exec(['tmux', 'send-keys', '-t', this.target, '-l', '--', code])
    if (sent.code !== 0) throw new Error('tmux send-keys failed for the provider login')
    const entered = await this.options.exec(['tmux', 'send-keys', '-t', this.target, 'Enter'])
    if (entered.code !== 0) throw new Error('tmux send-keys failed for the provider login')
  }
}
