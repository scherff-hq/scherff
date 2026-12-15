import type { ActionButton, Block } from '@scherff/sdk'
import type { HubSession } from '../sessions/directory'
import { loud, post, sessionAccount } from './context'
import type { FlowDeps } from './context'
import { handoffRows } from './offline'

const CONTEXT_WARN_RATIO = 0.8

export class Done {
  private readonly limits = new Set<string>()

  constructor(private readonly deps: FlowDeps) {}

  async post(s: HubSession): Promise<void> {
    const caps = this.deps.directory.providers.capabilitiesOf(s.machineId, s.provider)
    const blocks: Block[] = [{ type: 'notice', code: 'done' }]
    const used = s.contextUsed
    const limit = s.contextLimit
    const warn = used !== undefined && limit !== undefined && limit > 0 && used / limit >= CONTEXT_WARN_RATIO
    if (caps.context && used !== undefined && limit !== undefined) blocks.push({ type: 'context', used, limit })
    const rows: ActionButton[][] = []
    const switchRow = this.switchRow(s)
    if (switchRow !== undefined) rows.push(switchRow)
    if (warn && caps.compact) rows.push(this.compactRow(s))
    if (s.connected && s.status !== 'ended' && this.deps.isOnline(s.machineId)) rows.push(...(await handoffRows(this.deps, s)))
    await post(this.deps, s, { author: { kind: 'system' }, blocks, actions: rows, notify: await loud(this.deps) })
  }

  async quota(s: HubSession, limitId: string): Promise<void> {
    const account = sessionAccount(this.deps, s)
    if (account === undefined || this.limits.has(limitId)) return
    this.limits.add(limitId)
    const row = this.switchRow(s)
    await post(this.deps, s, {
      author: { kind: 'system' },
      blocks: [{ type: 'notice', code: 'quota_full', params: { account: account.label } }],
      ...(row === undefined ? {} : { actions: [row] }),
      notify: await loud(this.deps),
    })
  }

  async contextFull(s: HubSession, limitId: string): Promise<void> {
    if (this.limits.has(limitId)) return
    this.limits.add(limitId)
    await post(this.deps, s, {
      author: { kind: 'system' },
      blocks: [{ type: 'notice', code: 'context_full' }],
      ...(this.deps.directory.providers.capabilitiesOf(s.machineId, s.provider).compact && s.conversationId !== undefined
        ? { actions: [this.compactRow(s)] }
        : {}),
      notify: await loud(this.deps),
    })
  }

  private switchRow(s: HubSession): ActionButton[] | undefined {
    const account = sessionAccount(this.deps, s)
    if (account?.switchable !== true || s.sessionId === undefined || s.conversationId === undefined) return undefined
    return [this.deps.records.button({ type: 'session.switchAccount', conversationId: s.conversationId }, { code: 'button_switch_account' })]
  }

  private compactRow(s: HubSession): ActionButton[] {
    if (s.conversationId === undefined) return []
    return [this.deps.records.button({ type: 'session.compact', conversationId: s.conversationId }, { code: 'button_compact' })]
  }
}
