import type { HookEvent, PermissionRequest, Recap, SessionInfo } from '@scherff/protocol'
import { ASK_TIMEOUT_MS } from '../local/hook-timeouts'
import { isSubagentEvent } from '../sessions/hook-status'
import type { CoreContext } from './context'
import { byteSize, fitHook, fitPermission, truncate } from './fit'

interface PendingHook {
  resolve(v: object): void
  timer: unknown
}

interface OpenPermission {
  tag: string
  request: PermissionRequest
}

const PERMISSION_CLOSING_HOOKS = new Set(['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'StopFailure'])
const SUBAGENT_PERMISSION_CLOSING_HOOKS = new Set(['PreToolUse', 'PostToolUse'])

export class HookRelay {
  private pending = new Map<string, PendingHook>()
  private permissions = new Map<string, OpenPermission>()

  constructor(private readonly ctx: CoreContext) {}

  open(): OpenPermission[] {
    return [...this.permissions.values()]
  }

  addPermission(tag: string, req: PermissionRequest): void {
    this.permissions.set(req.request_id, { tag, request: fitPermission(req, Math.floor(this.ctx.budget / 8)) })
    this.ctx.send({ type: 'sessionEvent', event: { kind: 'permission', tag, request: fitPermission(req, this.ctx.budget) } })
  }

  answered(requestId: string): void {
    this.permissions.delete(requestId)
  }

  dropTag(tag: string): void {
    for (const [id, p] of [...this.permissions]) if (p.tag === tag) this.permissions.delete(id)
  }

  closePermissions(ev: HookEvent): void {
    const sub = isSubagentEvent(ev)
    if (!(sub ? SUBAGENT_PERMISSION_CLOSING_HOOKS : PERMISSION_CLOSING_HOOKS).has(ev.hook_event_name)) return
    if (sub && !ev.tool_name) return
    for (const [id, p] of [...this.permissions]) {
      if (p.tag === ev.tag && (!sub || p.request.tool_name === ev.tool_name)) this.permissions.delete(id)
    }
  }

  recapFor(ev: HookEvent, session: SessionInfo | undefined, given?: Recap): Recap | undefined {
    if (given !== undefined) return this.fitRecap(given)
    if (ev.hook_event_name !== 'SessionStart' || ev.source !== 'resume' || isSubagentEvent(ev) || !this.ctx.deps.recap) return undefined
    const path = ev.transcript_path ?? session?.transcriptPath
    if (!path) return undefined
    let found: Recap
    try {
      found = this.ctx.deps.recap(path)
    } catch (e) {
      this.ctx.failed(e)
      return undefined
    }
    return this.fitRecap(found)
  }

  private fitRecap(found: Recap): Recap {
    const room = Math.floor(this.ctx.budget / 4)
    const out: Recap = {}
    if (found.prompt !== undefined) out.prompt = truncate(found.prompt, room)
    if (found.reply !== undefined) out.reply = truncate(found.reply, room)
    if (found.images !== undefined) out.images = found.images
    return out
  }

  forward(ev: HookEvent, session: SessionInfo | undefined, recap: Recap | undefined): Promise<object> {
    const hook = fitHook(ev, this.ctx.budget - (session ? byteSize(session) : 0) - (recap ? byteSize(recap) : 0))
    const event = { kind: 'hook' as const, hook, ...(session ? { session } : {}), ...(recap ? { recap } : {}) }
    if (!needsReply(ev)) {
      this.ctx.send({ type: 'sessionEvent', event })
      return Promise.resolve({})
    }
    const hookId = this.ctx.newId()
    const reply = new Promise<object>((resolve) => {
      const timer = this.ctx.clock.setTimeout(() => {
        this.settle(hookId, {})
      }, this.ctx.deps.hookTimeoutMs ?? ASK_TIMEOUT_MS)
      this.pending.set(hookId, { resolve, timer })
    })
    if (!this.ctx.send({ type: 'sessionEvent', event: { ...event, hookId } })) this.settle(hookId, {})
    return reply
  }

  settle(hookId: string, response: object): void {
    const p = this.pending.get(hookId)
    if (!p) return
    this.pending.delete(hookId)
    this.ctx.clock.clearTimeout(p.timer)
    p.resolve(response)
  }

  release(): void {
    for (const id of [...this.pending.keys()]) this.settle(id, {})
  }
}

function needsReply(ev: HookEvent): boolean {
  return ev.hook_event_name === 'PreToolUse' && ev.tool_name === 'AskUserQuestion' && !isSubagentEvent(ev)
}
