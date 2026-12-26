import {
  FILE_DONE_TIMEOUT_MS,
  agentErrorCodeSchema,
  agentToBridgeSchema,
  type AgentErrorCode,
  type AlarmOp,
  type AlarmOutcome,
  type JobOp,
  type JobOutcome,
  type AgentToBridge,
  type BridgeToAgent,
  type PermissionRequest,
} from '@scherff/protocol'
import { realClock, type Clock } from '../util/clock'
import { deliveredAt } from '../util/delivered-at'
import type { FileResult, HandoffResult } from './results'

export interface WebSocketLike {
  send(data: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: ((e?: { code?: number }) => void) | null
  onerror: (() => void) | null
}

export interface BridgeDeps {
  connect(): WebSocketLike
  notify(method: string, params: object): Promise<void>
  tag: string
  cwd: string
  branch?: string | undefined
  name?: string | undefined
  pid?: number | undefined
  account?: string | undefined
  pane?: string | undefined
  setTimer?: (fn: () => void, ms: number) => void
  newId?: () => string
  clock?: Pick<Clock, 'now'>
  timeZone?: string
}

export const SEND_FILE_TIMEOUT_MS = FILE_DONE_TIMEOUT_MS + 15_000
export const JOB_REPLY_TIMEOUT_MS = 15_000
export const JOB_START_REPLY_TIMEOUT_MS = 90_000

const MAX_BACKOFF_MS = 5000
const BACKOFF_MS = [1000, 2000, MAX_BACKOFF_MS]
const POLICY_VIOLATION = 1008
const MAX_REJECTIONS = 3

const NOT_CONNECTED = { ok: false, error: 'session_not_connected' } as const
const HUB_OFFLINE: AlarmOutcome = { ok: false, error: { code: 'hub_offline' } }
const JOB_OFFLINE: JobOutcome = { ok: false, error: { code: 'session_not_connected' } }
const JOB_UNANSWERED: JobOutcome = { ok: false, error: { code: 'not_implemented' } }
const FAILED = { ok: false, error: 'internal' } as const

export class BridgeCore {
  private ws: WebSocketLike | undefined
  private open = false
  private attempt = 0
  private rejected = false
  private rejections = 0
  private readonly sends = new Map<string, (r: FileResult) => void>()
  private readonly handoffs = new Map<string, (r: HandoffResult) => void>()
  private readonly alarms = new Map<string, (r: AlarmOutcome) => void>()
  private readonly jobs = new Map<string, (r: JobOutcome) => void>()

  constructor(private readonly deps: BridgeDeps) {}

  start(): void {
    if (this.rejected) return
    let ws: WebSocketLike
    try {
      ws = this.deps.connect()
    } catch {
      this.scheduleReconnect()
      return
    }
    this.ws = ws
    this.open = false
    let closed = false
    let opened = false
    const onGone = () => {
      if (closed) return
      closed = true
      this.open = false
      if (this.ws === ws) this.ws = undefined
      for (const [id, resolve] of [...this.handoffs]) {
        this.handoffs.delete(id)
        resolve(FAILED)
      }
      for (const [id, resolve] of [...this.alarms]) {
        this.alarms.delete(id)
        resolve(HUB_OFFLINE)
      }
      for (const [id, resolve] of [...this.jobs]) {
        this.jobs.delete(id)
        resolve(JOB_OFFLINE)
      }
      this.scheduleReconnect()
    }
    ws.onopen = () => {
      this.open = true
      opened = true
      ws.send(JSON.stringify(this.hello()))
    }
    ws.onmessage = (e) => {
      this.accepted()
      this.handle(String(e.data))
    }
    ws.onclose = (e) => {
      if (e?.code === POLICY_VIOLATION) {
        if (++this.rejections >= MAX_REJECTIONS) this.rejected = true
      } else if (opened) {
        this.accepted()
      }
      onGone()
    }
    ws.onerror = onGone
  }

  private hello(): BridgeToAgent {
    const { tag, cwd, name, branch, pid, account, pane } = this.deps
    return {
      type: 'hello',
      tag,
      cwd,
      ...(name === undefined ? {} : { name }),
      ...(branch === undefined ? {} : { branch }),
      ...(pid === undefined ? {} : { pid }),
      ...(account === undefined ? {} : { account }),
      ...(pane === undefined ? {} : { pane }),
    }
  }

  onPermissionRequest(params: Omit<PermissionRequest, 'type'>): void {
    if (!this.ws || !this.open) return
    const msg: BridgeToAgent = {
      type: 'permission_request',
      request_id: params.request_id,
      tool_name: params.tool_name,
      description: params.description,
      input_preview: params.input_preview,
    }
    this.ws.send(JSON.stringify(msg))
  }

  sendFile(path: string, caption?: string): Promise<FileResult> {
    if (!this.ws || !this.open) return Promise.resolve(NOT_CONNECTED)
    const id = this.deps.newId?.() ?? crypto.randomUUID()
    const msg: BridgeToAgent = { type: 'send_file', id, path, ...(caption ? { caption } : {}) }
    const reply = new Promise<FileResult>((resolve) => this.sends.set(id, resolve))
    this.timer(() => {
      this.settleSend(id, FAILED)
    }, SEND_FILE_TIMEOUT_MS)
    this.ws.send(JSON.stringify(msg))
    return reply
  }

  handoff(notePath: string): Promise<HandoffResult> {
    if (!this.ws || !this.open) return Promise.resolve(NOT_CONNECTED)
    const id = this.deps.newId?.() ?? crypto.randomUUID()
    const msg: BridgeToAgent = { type: 'handoff', id, notePath }
    const reply = new Promise<HandoffResult>((resolve) => this.handoffs.set(id, resolve))
    this.ws.send(JSON.stringify(msg))
    return reply
  }

  alarm(op: AlarmOp): Promise<AlarmOutcome> {
    if (!this.ws || !this.open) return Promise.resolve(HUB_OFFLINE)
    const id = this.deps.newId?.() ?? crypto.randomUUID()
    const msg: BridgeToAgent = { type: 'alarm', id, op }
    const reply = new Promise<AlarmOutcome>((resolve) => this.alarms.set(id, resolve))
    this.ws.send(JSON.stringify(msg))
    return reply
  }

  job(op: JobOp): Promise<JobOutcome> {
    if (!this.ws || !this.open) return Promise.resolve(JOB_OFFLINE)
    const id = this.deps.newId?.() ?? crypto.randomUUID()
    const msg: BridgeToAgent = { type: 'job', id, op }
    const reply = new Promise<JobOutcome>((resolve) => this.jobs.set(id, resolve))
    this.timer(
      () => {
        this.settleJob(id, JOB_UNANSWERED)
      },
      op.kind === 'start' ? JOB_START_REPLY_TIMEOUT_MS : JOB_REPLY_TIMEOUT_MS,
    )
    this.ws.send(JSON.stringify(msg))
    return reply
  }

  private settleJob(id: string, outcome: JobOutcome): void {
    const resolve = this.jobs.get(id)
    if (!resolve) return
    this.jobs.delete(id)
    resolve(outcome)
  }

  private timer(fn: () => void, ms: number): void {
    const timer = this.deps.setTimer ?? ((f, delay) => void setTimeout(f, delay))
    timer(fn, ms)
  }

  private settleSend(id: string, r: FileResult): void {
    const resolve = this.sends.get(id)
    if (!resolve) return
    this.sends.delete(id)
    resolve(r)
  }

  private accepted(): void {
    this.attempt = 0
    this.rejections = 0
  }

  private scheduleReconnect(): void {
    if (this.rejected) return
    const ms = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)] ?? MAX_BACKOFF_MS
    this.attempt++
    this.timer(() => {
      this.start()
    }, ms)
  }

  private handle(raw: string): void {
    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch {
      return
    }
    const parsed = agentToBridgeSchema.safeParse(json)
    if (parsed.success) this.dispatch(parsed.data)
  }

  private dispatch(msg: AgentToBridge): void {
    switch (msg.type) {
      case 'inbound':
        this.deps
          .notify('notifications/claude/channel', { content: msg.text, meta: deliveredAt((this.deps.clock ?? realClock).now(), this.deps.timeZone) })
          .catch(ignore)
        return
      case 'send_file_result':
        this.settleSend(msg.id, msg.error === undefined ? { ok: msg.ok } : { ok: msg.ok, error: codeOf(msg.error) })
        return
      case 'alarm_result': {
        const resolve = this.alarms.get(msg.id)
        if (!resolve) return
        this.alarms.delete(msg.id)
        resolve(msg.outcome)
        return
      }
      case 'job_result': {
        this.settleJob(msg.id, msg.outcome)
        return
      }
      case 'handoff_result': {
        const resolve = this.handoffs.get(msg.id)
        if (!resolve) return
        this.handoffs.delete(msg.id)
        resolve({
          ok: msg.ok,
          ...(msg.title === undefined ? {} : { title: msg.title }),
          ...(msg.error === undefined ? {} : { error: codeOf(msg.error) }),
        })
        return
      }
      case 'verdict':
        this.deps.notify('notifications/claude/channel/permission', { request_id: msg.request_id.toLowerCase(), behavior: msg.behavior }).catch(ignore)
    }
  }
}

function codeOf(error: string): AgentErrorCode {
  const parsed = agentErrorCodeSchema.safeParse(error)
  return parsed.success ? parsed.data : 'internal'
}

function ignore(): void {
  return undefined
}

export function parseSessionName(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '-n' || argv[i] === '--name') && argv[i + 1] !== undefined) return argv[i + 1]
  }
  return undefined
}
