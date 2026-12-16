import { bridgeToAgentSchema, type AgentToBridge, type AlarmOutcome, type JobOutcome } from '@scherff/protocol'
import type { SessionTable } from '../sessions/session-table'
import { nonEmpty } from '../util/text'
import type { LocalApiEvents } from './local-api'
import type { FileResult, HandoffResult } from './results'

export interface SocketData {
  tag?: string
  pid?: number
}

export type BridgeSocket = Bun.ServerWebSocket<SocketData>

const PROTOCOL_ERROR = 1003
const POLICY_VIOLATION = 1008

export class BridgeSockets {
  private readonly bridges = new Map<string, BridgeSocket>()

  constructor(
    private readonly table: SessionTable,
    private readonly events: LocalApiEvents,
  ) {}

  message(ws: BridgeSocket, raw: string | Buffer): void {
    let msg: unknown
    try {
      msg = JSON.parse(String(raw))
    } catch {
      ws.close(PROTOCOL_ERROR, 'invalid json')
      return
    }
    if (typeof msg !== 'object' || msg === null) {
      ws.close(PROTOCOL_ERROR, 'invalid frame')
      return
    }
    if (ws.data.tag === undefined) this.hello(ws, msg)
    else this.frame(ws, ws.data.tag, msg)
  }

  close(ws: BridgeSocket): void {
    const tag = ws.data.tag
    if (tag === undefined || this.bridges.get(tag) !== ws) return
    this.bridges.delete(tag)
    this.table.onBridgeGone(tag)
    const s = this.table.get(tag)
    if (s) this.events.onBridgeChange(s)
  }

  send(tag: string, msg: AgentToBridge): boolean {
    const ws = this.bridges.get(tag)
    if (!ws) return false
    ws.send(JSON.stringify(msg))
    return true
  }

  private hello(ws: BridgeSocket, msg: unknown): void {
    const parsed = bridgeToAgentSchema.safeParse(msg)
    if (!parsed.success || parsed.data.type !== 'hello') {
      ws.close(POLICY_VIOLATION, 'hello required')
      return
    }
    const h = parsed.data
    const previous = this.bridges.get(h.tag)
    if (previous && previous !== ws && previous.data.pid !== h.pid) {
      ws.close(POLICY_VIOLATION, 'tag in use')
      return
    }
    this.bridges.set(h.tag, ws)
    ws.data.tag = h.tag
    if (h.pid !== undefined) ws.data.pid = h.pid
    if (previous && previous !== ws) previous.close(1000, 'replaced')
    const { tag, cwd, name, branch, pid } = h
    this.events.onBridgeChange(this.table.onBridgeHello({ tag, cwd, name, branch, pid, account: nonEmpty(h.account), pane: nonEmpty(h.pane) }))
  }

  private reply<T extends { ok: boolean }>(ws: BridgeSocket, tag: string, wrap: (r: T) => AgentToBridge): (r: T) => void {
    return (r) => {
      if (this.bridges.get(tag) === ws) ws.send(JSON.stringify(wrap(r)))
    }
  }

  private frame(ws: BridgeSocket, tag: string, msg: unknown): void {
    const parsed = bridgeToAgentSchema.safeParse(msg)
    if (!parsed.success) return
    const frame = parsed.data
    if (frame.type === 'permission_request') {
      this.events.onPermissionRequest(tag, frame)
    } else if (frame.type === 'send_file') {
      const send = this.reply<FileResult>(ws, tag, (r) => ({ type: 'send_file_result', id: frame.id, ...r }))
      if (!this.events.onSendFile) send({ ok: false, error: 'not_implemented' })
      else
        this.events.onSendFile(tag, frame.path, frame.caption).then(send, () => {
          send({ ok: false, error: 'internal' })
        })
    } else if (frame.type === 'alarm') {
      const send = this.reply<AlarmOutcome>(ws, tag, (outcome) => ({ type: 'alarm_result', id: frame.id, outcome }))
      if (!this.events.onAlarm) send({ ok: false, error: { code: 'not_implemented' } })
      else
        this.events.onAlarm(tag, frame.op).then(send, () => {
          send({ ok: false, error: { code: 'internal' } })
        })
    } else if (frame.type === 'job') {
      const send = this.reply<JobOutcome>(ws, tag, (outcome) => ({ type: 'job_result', id: frame.id, outcome }))
      if (!this.events.onJob) send({ ok: false, error: { code: 'not_implemented' } })
      else
        this.events.onJob(tag, frame.op).then(send, () => {
          send({ ok: false, error: { code: 'internal' } })
        })
    } else if (frame.type === 'handoff') {
      const send = this.reply<HandoffResult>(ws, tag, (r) => ({ type: 'handoff_result', id: frame.id, ...r }))
      if (!this.events.onHandoff) send({ ok: false, error: 'not_implemented' })
      else
        this.events.onHandoff(tag, frame.notePath).then(send, () => {
          send({ ok: false, error: 'internal' })
        })
    }
  }
}
