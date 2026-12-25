import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { modelIdSchema, nextTitle } from '@scherff/protocol'
import type { AgentError, SessionInfo } from '@scherff/protocol'
import type { ModelChoice } from '../accounts/accounts'
import { accountModel, transcriptModel } from '../connections/session-model'
import type { HandoffResult } from '../local/results'
import { AgentFailure, agentErrorOf } from '../util/failure'
import { keptModel } from './claude-model'
import type { CoreContext } from './context'
import { CLAUDE_PROVIDER } from './providers'
import { instructionText, needsRollover, notePathFor, type InstructionReason, type RolloverConfig } from './rollover-text'

export interface RolloverTarget {
  provider: string
  accountId?: string | undefined
  keep: boolean
}

const ROLLOVER_POLL_MS = 500

const TITLE_MAX = 200

export class Rollover {
  private readonly handoffs = new Set<string>()
  private readonly handedOff = new Set<string>()
  private readonly instructed = new Set<string>()
  private readonly targets = new Map<string, RolloverTarget>()

  constructor(
    private readonly ctx: CoreContext,
    private readonly running: (tag: string) => number,
  ) {}

  instruct(tag: string, s: SessionInfo | undefined): void {
    const cfg = this.ctx.deps.rollover
    const home = this.ctx.deps.scherffHome
    if (!cfg || home === undefined || !s || this.handoffs.has(tag) || this.handedOff.has(tag) || this.instructed.has(tag)) return
    if (!this.targets.has(tag) && !needsRollover(s.contextUsed, cfg)) return
    this.instructed.add(tag)
    this.sendInstruction(tag, home, this.targets.has(tag) ? 'continue' : 'size')
  }

  start(tag: string, target: RolloverTarget): void {
    const { deps } = this.ctx
    const home = deps.scherffHome
    if (!deps.rollover || home === undefined) throw new AgentFailure('rollover_not_configured')
    const s = deps.sessions().find((x) => x.tag === tag)
    if (!s) throw new AgentFailure('unknown_session', { tag })
    if (this.handoffs.has(tag) || this.targets.has(tag) || this.instructed.has(tag)) throw new AgentFailure('rollover_in_progress', { tag })
    if (this.running(tag) > 0) throw new AgentFailure('background_agents_running', { tag })
    this.requireProvider(target.provider)
    this.handedOff.delete(tag)
    this.targets.set(tag, target)
    if (deps.acp?.owns(tag) === true && s.status !== 'idle') return
    this.instructed.add(tag)
    if (!this.sendInstruction(tag, home, 'continue')) {
      this.instructed.delete(tag)
      this.targets.delete(tag)
      throw new AgentFailure('session_not_connected', { tag })
    }
  }

  private sendInstruction(tag: string, home: string, reason: InstructionReason): boolean {
    const channel = this.ctx.deps.acp?.owns(tag) === true ? ({ kind: 'tool' } as const) : ({ kind: 'file', path: notePathFor(home, tag) } as const)
    try {
      return this.deliver(tag, instructionText(reason, channel))
    } catch (e) {
      this.ctx.failed(e)
      return false
    }
  }

  deliver(tag: string, text: string): boolean {
    const { deps } = this.ctx
    if (deps.acp?.owns(tag) === true) {
      deps.acp.inbound(tag, text)
      return true
    }
    return deps.sendToBridge(tag, { type: 'inbound', text })
  }

  forget(tag: string): void {
    this.targets.delete(tag)
    this.instructed.delete(tag)
    this.handedOff.delete(tag)
  }

  private requireProvider(provider: string): void {
    if (provider !== CLAUDE_PROVIDER.id && this.ctx.deps.acp?.has(provider) !== true) throw this.providerUnknown(provider)
  }

  private providerUnknown(provider: string): AgentFailure {
    return new AgentFailure('provider_unknown', { provider, machine: this.ctx.deps.name })
  }

  handoff(tag: string, notePath: string): Promise<HandoffResult> {
    return this.run(tag, () => readNote(notePath))
  }

  handoffNote(tag: string, note: string): Promise<HandoffResult> {
    const home = this.ctx.deps.scherffHome
    return this.run(tag, () => requireNote(note, home === undefined ? tag : notePathFor(home, tag)))
  }

  private async run(tag: string, load: () => string): Promise<HandoffResult> {
    const cfg = this.ctx.deps.rollover
    if (!cfg) return { ok: false, error: 'rollover_not_configured' }
    if (this.handoffs.has(tag)) return { ok: false, error: 'rollover_in_progress' }
    if (this.running(tag) > 0) return { ok: false, error: 'background_agents_running' }
    this.handoffs.add(tag)
    const target = this.targets.get(tag)
    try {
      return await this.rollOver(tag, load, cfg)
    } catch (e) {
      const error = agentErrorOf(e)
      if (target !== undefined) this.reportFailure(tag, target, error)
      return { ok: false, error: error.code }
    } finally {
      this.handoffs.delete(tag)
    }
  }

  private reportFailure(tag: string, target: RolloverTarget, error: AgentError): void {
    this.targets.delete(tag)
    this.instructed.delete(tag)
    this.ctx.send({ type: 'rolloverFailed', tag, toProvider: target.provider, error })
  }

  private async rollOver(tag: string, load: () => string, cfg: RolloverConfig): Promise<HandoffResult> {
    const { deps } = this.ctx
    const old = deps.sessions().find((s) => s.tag === tag)
    if (!old) throw new AgentFailure('unknown_session', { tag })
    if (this.handedOff.has(tag)) throw new AgentFailure('rollover_in_progress', { tag })
    if (!this.targets.has(tag) && !needsRollover(old.contextUsed, cfg)) throw new AgentFailure('rollover_not_requested', { tag })
    const note = load()
    const base = old.name ?? old.transcriptTitle ?? old.conversationTitle ?? basename(old.cwd)
    const title = nextTitle(
      base,
      deps.sessions().flatMap((s) => (s.name === undefined ? [] : [s.name])),
    )
    const target = this.targets.get(tag) ?? { provider: old.provider, accountId: old.account, keep: false }
    this.requireProvider(target.provider)
    const newTag = await this.open(target, old.cwd, title, await this.modelFor(target, old))
    const fresh = await this.waitForHello(newTag, cfg.helloTimeoutMs)
    if (!fresh) {
      await this.closeQuietly(newTag)
      throw new AgentFailure('rollover_hello_timeout')
    }
    await this.deliverOrClose(fresh.tag, note)
    this.targets.delete(tag)
    if (target.keep) {
      this.instructed.delete(tag)
      this.handedOff.add(tag)
    }
    this.ctx.send({ type: 'rollover', tag, toTitle: title.slice(0, TITLE_MAX), toTag: fresh.tag, toProvider: target.provider, keep: target.keep })
    if (!target.keep && !(await this.closeQuietly(tag, old.pane))) {
      this.ctx.send({ type: 'rolloverFailed', tag, toProvider: target.provider, error: { code: 'close_failed' } })
      return { ok: true, title, error: 'close_failed' }
    }
    return { ok: true, title }
  }

  private async deliverOrClose(tag: string, note: string): Promise<void> {
    let delivered: boolean
    try {
      delivered = this.deliver(tag, note)
    } catch (e) {
      await this.closeQuietly(tag)
      throw e
    }
    if (delivered) return
    await this.closeQuietly(tag)
    throw new AgentFailure('session_not_connected', { tag })
  }

  private async modelFor(target: RolloverTarget, old: SessionInfo): Promise<ModelChoice | undefined> {
    const { deps } = this.ctx
    if (target.provider !== CLAUDE_PROVIDER.id) {
      const id = target.provider === old.provider && target.accountId === old.account ? deps.acp?.modelOf(old.tag) : undefined
      return id === undefined ? undefined : { id }
    }
    const translated = await accountModel(deps, target.accountId, () => transcriptModel(deps, old.sessionId, old.cwd, old.transcriptPath) ?? old.model)
    if (translated !== undefined) return translated
    const kept = target.accountId === old.account ? keptModel(deps, old.sessionId) : undefined
    if (kept !== undefined) return kept
    if (target.accountId === undefined || target.accountId !== old.account) return undefined
    const paid = deps.accounts().some((a) => a.id === target.accountId && a.api !== undefined)
    return paid && old.model !== undefined && modelIdSchema.safeParse(old.model).success ? { id: old.model } : undefined
  }

  private open(target: RolloverTarget, cwd: string, title: string, model?: ModelChoice): Promise<string> {
    const { launcher, acp } = this.ctx.deps
    if (target.provider === CLAUDE_PROVIDER.id) return launcher.startNew(cwd, title, target.accountId, model)
    if (acp === undefined) throw this.providerUnknown(target.provider)
    return acp.start(target.provider, cwd, title, target.accountId, model?.id)
  }

  private async waitForHello(tag: string, timeoutMs: number): Promise<SessionInfo | undefined> {
    const { clock, deps } = this.ctx
    const deadline = clock.now() + timeoutMs
    for (;;) {
      const fresh = deps.sessions().find((s) => s.tag === tag && s.connected)
      if (fresh || clock.now() >= deadline) return fresh
      await new Promise<void>((resolve) => clock.setTimeout(resolve, ROLLOVER_POLL_MS))
    }
  }

  private async closeQuietly(tag: string, pane?: string): Promise<boolean> {
    const { acp, launcher } = this.ctx.deps
    try {
      return acp?.owns(tag) === true ? await acp.end(tag) : await launcher.close(tag, pane)
    } catch (e) {
      this.ctx.failed(e)
      return false
    }
  }
}

function readNote(path: string): string {
  let note: string
  try {
    note = readFileSync(path, 'utf8')
  } catch (e) {
    throw new AgentFailure('rollover_note_missing', { path }, undefined, { cause: e })
  }
  return requireNote(note, path)
}

function requireNote(note: string, path: string): string {
  if (!note.trim()) throw new AgentFailure('rollover_note_empty', { path })
  return note
}
