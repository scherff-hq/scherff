import type { PermissionOption } from '@scherff/protocol'
import type { ProviderConfig } from '../config/agent-config'
import { AgentFailure } from '../util/failure'
import { deliveredAt } from '../util/delivered-at'
import type { SessionHost } from './host'
import { setModel, type Opened } from './open'
import { CANCELLED, chosenOutcome, parsePermission, type Outcome } from './permissions'
import { ActivityLog } from './activity-log'
import { ActivityWriter } from './activity-writer'
import { buildPrompt } from './prompt'
import { AcpError, methodNotFound, type AcpConnection } from './rpc'
import { UpdateStream } from './updates'
import { z } from 'zod'

const promptResultSchema = z.looseObject({ stopReason: z.string() })

const updateParamsSchema = z.looseObject({ sessionId: z.string(), update: z.unknown() })

interface OpenPermission {
  options: PermissionOption[]
  resolve(outcome: Outcome): void
}

function outcomeText(options: PermissionOption[], outcome: Outcome): string {
  if (outcome.outcome.outcome === 'cancelled') return 'cancelled'
  const picked = outcome.outcome.optionId
  return options.find((o) => o.optionId === picked)?.name ?? picked
}

export interface SessionStart {
  tag: string
  cwd: string
  provider: ProviderConfig
  opened: Opened
  source?: 'startup' | 'resume'
}

export class AcpSession {
  readonly tag: string
  readonly cwd: string
  readonly sessionId: string
  readonly providerId: string
  readonly activity = new ActivityLog()
  private readonly conn: AcpConnection
  private readonly stream: UpdateStream
  private readonly writer = new ActivityWriter(this.activity)
  private readonly permissions = new Map<string, OpenPermission>()
  private turn: Promise<void> | undefined
  private lastPrompt = ''
  private closing: Promise<void> | undefined
  private finished = false

  constructor(
    private readonly host: SessionHost,
    private readonly start: SessionStart,
  ) {
    this.tag = start.tag
    this.cwd = start.cwd
    this.sessionId = start.opened.sessionId
    this.providerId = start.provider.id
    this.conn = start.opened.conn
    this.stream = new UpdateStream(
      {
        mirror: (events) => {
          host.mirror(this.tag, events)
        },
        usage: (used, size) => {
          host.context(this.tag, used, size)
        },
        mode: (modeId) => {
          host.log(`mode is now ${modeId}`)
        },
        log: (line) => {
          host.log(line)
        },
      },
      host.clock,
      host.flushMs,
      this.writer,
    )
    this.conn.onNotification((method, params) => {
      this.onNotification(method, params)
    })
    this.conn.onRequest((method, params) => this.onAgentRequest(method, params))
    this.conn.onExit((info) => {
      this.onExit(info.code, info.stderr.at(-1))
    })
  }

  get live(): boolean {
    return !this.finished
  }

  announce(): void {
    this.host.hook(this.tag, 'SessionStart', {
      source: this.start.source ?? 'startup',
      ...(this.start.opened.model === undefined ? {} : { model: this.start.opened.model }),
    })
  }

  inbound(text: string): void {
    if (this.finished || this.closing !== undefined) throw new AgentFailure('session_not_connected', { tag: this.tag })
    if (this.turn !== undefined) throw new AgentFailure('session_not_connected', { tag: this.tag }, 'a turn is running')
    this.turn = this.runTurn(text)
  }

  async setModel(model: string): Promise<void> {
    if (this.finished || this.closing !== undefined) throw new AgentFailure('session_not_connected', { tag: this.tag })
    if (this.turn !== undefined) throw new AgentFailure('session_not_connected', { tag: this.tag }, 'a turn is running')
    await setModel(this.conn, this.sessionId, model, this.start.provider.initTimeoutMs)
  }

  verdict(requestId: string, behavior: 'allow' | 'deny', optionId: string | undefined): void {
    const open = this.permissions.get(requestId)
    if (open === undefined) return
    const outcome = chosenOutcome(open.options, behavior, optionId)
    if (outcome === undefined) throw new AgentFailure('invalid_command', { tag: this.tag }, 'option not offered')
    this.permissions.delete(requestId)
    this.writer.permissionOutcome(outcomeText(open.options, outcome))
    open.resolve(outcome)
  }

  end(): Promise<void> {
    this.closing ??= this.shutdown()
    return this.closing
  }

  private async shutdown(): Promise<void> {
    if (!this.finished && this.turn !== undefined) {
      this.conn.notify('session/cancel', { sessionId: this.sessionId })
      this.cancelPermissions()
      await this.settled(this.turn)
    }
    this.cancelPermissions()
    await this.conn.close()
    this.finish({ reason: 'closed' })
  }

  private async settled(turn: Promise<void>): Promise<void> {
    const { clock, killMs } = this.host
    let timer: unknown
    const limit = new Promise<void>((resolve) => {
      timer = clock.setTimeout(resolve, killMs)
    })
    await Promise.race([turn, limit])
    clock.clearTimeout(timer)
  }

  private cancelPermissions(): void {
    for (const [id, open] of [...this.permissions]) {
      this.permissions.delete(id)
      this.writer.permissionOutcome(outcomeText(open.options, CANCELLED))
      open.resolve(CANCELLED)
    }
  }

  private async runTurn(text: string): Promise<void> {
    this.stream.beginTurn()
    this.lastPrompt = text
    this.writer.prompt(text)
    this.host.hook(this.tag, 'UserPromptSubmit', { prompt: text })
    const fields = await this.prompt(text)
    if (this.finished) return
    this.turn = undefined
    this.cancelPermissions()
    this.stream.flush()
    if (typeof fields.error === 'string') this.writer.error(fields.error)
    this.writer.turnEnd(typeof fields.stop_reason === 'string' ? fields.stop_reason : undefined)
    if (this.closing !== undefined) return
    this.host.hook(this.tag, 'Stop', fields, { prompt: this.lastPrompt, reply: this.stream.reply() })
  }

  private async prompt(text: string): Promise<Record<string, unknown>> {
    const { provider, opened } = this.start
    try {
      const { delivered, tz } = deliveredAt(this.host.clock.now())
      const blocks = [
        { type: 'text', text: `[message delivered at ${delivered} (${tz}); use as the current time when it arrived]` },
        ...(await buildPrompt(text, { inboxDir: this.host.inboxDir, image: opened.image })),
      ]
      const raw = await this.conn.request('session/prompt', { sessionId: this.sessionId, prompt: blocks }, provider.promptTimeoutMs ?? null)
      const { stopReason } = promptResultSchema.parse(raw)
      return stopReason === 'end_turn' || stopReason === 'cancelled' ? {} : { stop_reason: stopReason }
    } catch (e) {
      if (e instanceof AcpError && e.kind === 'provider_exited') return {}
      if (e instanceof AcpError && e.kind === 'timeout') {
        this.conn.notify('session/cancel', { sessionId: this.sessionId })
        return { stop_reason: 'timeout' }
      }
      this.host.log(`prompt failed: ${e instanceof Error ? e.message : String(e)}`)
      return { stop_reason: 'error', error: e instanceof Error ? e.message : String(e) }
    }
  }

  private onNotification(method: string, params: unknown): void {
    if (method !== 'session/update') return
    const parsed = updateParamsSchema.safeParse(params)
    if (parsed.success && parsed.data.sessionId === this.sessionId) this.stream.handle(parsed.data.update)
  }

  private onAgentRequest(method: string, params: unknown): Promise<unknown> {
    if (method !== 'session/request_permission') return Promise.reject(methodNotFound(method))
    const asked = parsePermission(params, (id) => this.stream.known(id))
    if (asked === undefined || this.finished) return Promise.resolve(CANCELLED)
    const requestId = this.host.newId()
    this.stream.flush()
    this.writer.permissionAsked({ title: asked.description, preview: asked.preview, options: asked.options })
    this.host.permission(this.tag, {
      type: 'permission_request',
      request_id: requestId,
      tool_name: asked.toolName,
      description: asked.description,
      input_preview: asked.preview,
      options: asked.options,
    })
    return new Promise<Outcome>((resolve) => {
      this.permissions.set(requestId, { options: asked.options, resolve })
    })
  }

  private onExit(code: number, lastStderr: string | undefined): void {
    if (this.closing !== undefined || this.finished) return
    this.finish({ reason: 'provider_exited', exit_code: code, ...(lastStderr === undefined || lastStderr === '' ? {} : { error: lastStderr }) })
  }

  private finish(fields: Record<string, unknown>): void {
    if (this.finished) return
    this.finished = true
    this.turn = undefined
    this.stream.flush()
    this.stream.dispose()
    this.cancelPermissions()
    if (typeof fields.error === 'string') this.writer.error(fields.error)
    this.writer.sessionEnd(typeof fields.reason === 'string' ? fields.reason : 'closed')
    this.host.hook(this.tag, 'SessionEnd', fields)
    this.host.gone(this.tag)
  }
}
