import { rmSync } from 'node:fs'
import { realClock, type Clock } from '../util/clock'
import type { Exec } from '../util/exec'
import { accountDir, authLogout, authStatus, provisionAccountDir, type Account } from './accounts'

export const LOGIN_TIMEOUT_MS = 5 * 60_000
export const VERIFY_TIMEOUT_MS = 60_000
export const PANE_POLL_MS = 500
export const VERIFY_POLL_MS = 2_000
export const PASTE_NEEDLE = 'Paste code here'
const URL_PATTERN = /https:\/\/\S*\/oauth\/authorize\?\S+/

export type LoginResult = { kind: 'saved'; email: string } | { kind: 'duplicate'; email: string } | { kind: 'failed' } | { kind: 'cancelled' }

export interface LoginEvents {
  onUrl(url: string): Promise<void>
  onDone(result: LoginResult): Promise<void>
}

export interface LoginFlowDeps {
  exec: Exec
  clock?: Clock | undefined
  scherffHome: string
  home?: string | undefined
  bin: string
  path?: string | undefined
  tmuxPrefix: string
  refreshDefault(): Promise<void>
  register(id: string, email: string): LoginResult
  ended(flow: LoginFlow): void
  onError(e: unknown): void
}

type Phase = 'starting' | 'awaiting_code' | 'verifying' | 'done'

export class LoginFlow {
  phase: Phase = 'starting'
  url: string | undefined
  readonly session: string
  private dir: string | undefined
  private readonly clock: Clock
  private readonly startedAt: number
  private codeAt = 0
  private timer: unknown
  private poll: unknown

  constructor(
    readonly id: string,
    private readonly deps: LoginFlowDeps,
    private readonly events: LoginEvents,
  ) {
    this.clock = deps.clock ?? realClock
    this.session = `${deps.tmuxPrefix}login-${id}`
    this.startedAt = this.clock.now()
  }

  start(): void {
    this.timer = this.clock.setTimeout(() => void this.finish({ kind: 'failed' }), LOGIN_TIMEOUT_MS)
    void this.guard(() => this.launch())
  }

  async submitCode(text: string): Promise<void> {
    if (this.phase !== 'awaiting_code') return
    const code = text.replace(/\s+/g, '')
    if (!code) return
    this.phase = 'verifying'
    this.codeAt = this.clock.now()
    this.clock.clearTimeout(this.timer)
    this.timer = undefined
    await this.guard(async () => {
      const typed = await this.deps.exec(['tmux', 'send-keys', '-t', this.session, '-l', '--', code])
      if (typed.code !== 0) throw new Error(`tmux send-keys failed for ${this.session}`)
      const entered = await this.deps.exec(['tmux', 'send-keys', '-t', this.session, 'Enter'])
      if (entered.code !== 0) throw new Error(`tmux send-keys failed for ${this.session}`)
      this.later(VERIFY_POLL_MS, () => this.verify())
    })
  }

  async finish(result: LoginResult): Promise<void> {
    if (this.phase === 'done') return
    this.phase = 'done'
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer)
    if (this.poll !== undefined) this.clock.clearTimeout(this.poll)
    this.deps.ended(this)
    await this.deps.exec(['tmux', 'kill-session', '-t', this.session]).catch((e: unknown) => {
      this.deps.onError(e)
    })
    if (result.kind !== 'saved') await this.discard()
    await this.events.onDone(result).catch((e: unknown) => {
      this.deps.onError(e)
    })
  }

  private get account(): Account {
    return { id: this.id, dir: this.dir ?? accountDir(this.id, this.deps.scherffHome), isDefault: false }
  }

  private async launch(): Promise<void> {
    this.dir = provisionAccountDir(this.id, { home: this.deps.home, scherffHome: this.deps.scherffHome })
    const path = this.deps.path ? ['-e', `PATH=${this.deps.path}`] : []
    const login = ['env', '-u', 'SCHERFF_TAG', `CLAUDE_CONFIG_DIR=${this.dir}`, 'BROWSER=/usr/bin/true', this.deps.bin, 'auth', 'login', '--claudeai']
    const created = await this.deps.exec([
      'tmux',
      'new-session',
      '-d',
      '-x',
      '400',
      '-y',
      '50',
      '-s',
      this.session,
      ...path,
      '-e',
      `SCHERFF_DIR=${this.deps.scherffHome}`,
      ...login,
    ])
    if (created.code !== 0) throw new Error(`tmux new-session failed for ${this.session}`)
    if (this.is('done')) {
      await this.deps.exec(['tmux', 'kill-session', '-t', this.session]).catch((e: unknown) => {
        this.deps.onError(e)
      })
      return
    }
    this.later(0, () => this.pollPane())
  }

  private async pollPane(): Promise<void> {
    if (!this.is('starting')) return
    const pane = await this.deps.exec(['tmux', 'capture-pane', '-p', '-J', '-t', this.session])
    if (!this.is('starting')) return
    if (pane.code !== 0) throw new Error(`tmux capture-pane failed for ${this.session}`)
    const url = URL_PATTERN.exec(pane.out)?.[0]
    if (url === undefined || !pane.out.includes(PASTE_NEEDLE)) {
      this.later(PANE_POLL_MS, () => this.pollPane())
      return
    }
    this.phase = 'awaiting_code'
    this.url = url
    await this.events.onUrl(url)
  }

  private is(phase: Phase): boolean {
    return this.phase === phase
  }

  private async verify(): Promise<void> {
    if (!this.is('verifying')) return
    const status = await authStatus(this.account, this.deps.exec, this.deps.bin)
    if (status.loggedIn && status.email) return this.complete(status.email)
    const deadline = Math.max(this.codeAt + VERIFY_TIMEOUT_MS, this.startedAt + LOGIN_TIMEOUT_MS)
    if (this.clock.now() >= deadline) return this.finish({ kind: 'failed' })
    this.later(VERIFY_POLL_MS, () => this.verify())
  }

  private async complete(email: string): Promise<void> {
    await this.deps.refreshDefault().catch((e: unknown) => {
      this.deps.onError(e)
    })
    if (!this.is('verifying')) return
    return this.finish(this.deps.register(this.id, email))
  }

  private async discard(): Promise<void> {
    if (!this.dir) return
    await authLogout(this.account, this.deps.exec, this.deps.bin).catch((e: unknown) => {
      this.deps.onError(e)
    })
    try {
      rmSync(this.dir, { recursive: true, force: true })
    } catch (e) {
      this.deps.onError(e)
    }
  }

  private later(ms: number, fn: () => Promise<void>): void {
    if (this.phase === 'done') return
    this.poll = this.clock.setTimeout(() => {
      this.poll = undefined
      void this.guard(fn)
    }, ms)
  }

  private async guard(fn: () => Promise<void>): Promise<void> {
    try {
      await fn()
    } catch (e) {
      this.deps.onError(e)
      await this.finish({ kind: 'failed' })
    }
  }
}
