import {
  MAX_HELLO_SESSIONS,
  OMITTED_TYPE,
  byteSize,
  type HookEvent,
  type InterruptedSession,
  type MirrorEvent,
  type PermissionRequest,
  type SessionInfo,
} from '@scherff/protocol'

export { MAX_BATCH_BYTES, byteSize, chunkItems } from '@scherff/protocol'

export function omittedLine(line: string): string {
  return JSON.stringify({ type: OMITTED_TYPE, bytes: Buffer.byteLength(line, 'utf8') })
}

export function transcriptLineBytes(line: string): number {
  return Buffer.byteLength(line, 'utf8') + 1
}

const HIGH_SURROGATE = /[\uD800-\uDBFF]$/

export function truncate(text: string, budget: number): string {
  if (byteSize(text) <= budget) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (byteSize(text.slice(0, mid).replace(HIGH_SURROGATE, '')) <= budget) lo = mid
    else hi = mid - 1
  }
  return `${text.slice(0, lo).replace(HIGH_SURROGATE, '')}…`
}

export function fitMirrorEvent(e: MirrorEvent, budget: number): MirrorEvent {
  if (byteSize(e) <= budget) return e
  const room = Math.max(0, budget - byteSize({ ...e, text: '', output: '', summary: '' }) - 16)
  switch (e.kind) {
    case 'text':
    case 'thought':
    case 'prompt':
      return { ...e, text: truncate(e.text, room) }
    case 'tool_call':
      return { ...e, summary: truncate(e.summary, room) }
    case 'tool_result':
      return { ...e, output: truncate(e.output, room) }
    case 'limit':
    case 'too_long':
      return { ...e, id: truncate(e.id, room) }
  }
}

const HOOK_FIELDS = [
  'tag',
  'hook_event_name',
  'source',
  'session_id',
  'cwd',
  'transcript_path',
  'model',
  'prompt',
  'tool_name',
  'tool_input',
  'pid',
  'agent_id',
] as const

const omitted = (value: unknown) => ({ type: OMITTED_TYPE, bytes: byteSize(value) })

export function fitHook(ev: HookEvent, budget: number): HookEvent {
  if (byteSize(ev) <= budget) return ev
  let out: HookEvent = { ...ev }
  if (out.tool_input !== undefined && byteSize(out.tool_input) > budget / 2) out.tool_input = omitted(out.tool_input)
  if (out.prompt !== undefined && byteSize(out.prompt) > budget / 2) out.prompt = truncate(out.prompt, Math.floor(budget / 2))
  if (byteSize(out) <= budget) return out
  const kept: Record<string, unknown> = {}
  for (const key of HOOK_FIELDS) if (out[key] !== undefined) kept[key] = out[key]
  out = kept as HookEvent
  if (byteSize(out) > budget && out.tool_input !== undefined) out.tool_input = omitted(out.tool_input)
  if (byteSize(out) > budget && out.prompt !== undefined) out.prompt = truncate(out.prompt, Math.max(0, budget - byteSize({ ...out, prompt: '' }) - 16))
  return out
}

export function fitPermission(req: PermissionRequest, budget: number): PermissionRequest {
  if (byteSize(req) <= budget) return req
  const room = Math.floor(budget / 2) - 16
  return { ...req, description: truncate(req.description, room), input_preview: truncate(req.input_preview, room) }
}

export function helloSessions(all: SessionInfo[]): SessionInfo[] {
  return [...all].sort((a, b) => Number(b.connected) - Number(a.connected) || b.lastSeen - a.lastSeen).slice(0, MAX_HELLO_SESSIONS)
}

export function helloFields(
  from: { sessions(): SessionInfo[]; interrupted?(): InterruptedSession[] },
  complete: (s: SessionInfo) => SessionInfo,
): { sessions: SessionInfo[]; interrupted?: InterruptedSession[] } {
  const interrupted = (from.interrupted?.() ?? []).slice(0, MAX_HELLO_SESSIONS)
  return { sessions: helloSessions(from.sessions()).map(complete), ...(interrupted.length === 0 ? {} : { interrupted }) }
}
