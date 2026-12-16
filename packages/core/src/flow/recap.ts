import type { HookEvent, Recap } from '@scherff/protocol'
import { isSubagentEvent } from '@scherff/protocol'
import type { HubSession } from '../sessions/directory'
import { post } from './context'
import type { FlowDeps } from './context'

export class RecapPoster {
  private readonly seen = new Set<string>()

  constructor(private readonly deps: FlowDeps) {}

  take(s: HubSession, hook: HookEvent, recap: Recap | undefined): Recap | undefined {
    if (hook.hook_event_name !== 'SessionStart' || hook.source !== 'resume' || isSubagentEvent(hook)) return undefined
    const key = `${s.key}:${hook.session_id}`
    if (this.seen.has(key)) return undefined
    this.seen.add(key)
    if (recap?.prompt === undefined && recap?.reply === undefined) return undefined
    return recap
  }

  async post(s: HubSession, recap: Recap): Promise<void> {
    if (!s.connected || s.status === 'ended') return
    await post(this.deps, s, { author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'recap' }] })
    if (recap.prompt !== undefined) await post(this.deps, s, { author: { kind: 'user' }, blocks: [{ type: 'markdown', text: recap.prompt }] })
    if (recap.reply !== undefined) await post(this.deps, s, { blocks: [{ type: 'markdown', text: recap.reply }] })
  }
}
