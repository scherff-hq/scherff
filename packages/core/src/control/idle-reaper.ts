import type { NoticeCode, NoticeParams } from '@scherff/sdk'
import { OK, refuse } from '../input/common'
import type { ActionHandler } from '../input/common'
import type { HubSession } from '../sessions/directory'
import { chainBack } from '../sessions/titles'
import type { Clock } from '../util/clock'
import { noticeBlock } from './chat'
import { inConversation } from './common'
import type { ControlDeps } from './common'

export const IDLE_SWEEP_MS = 60_000

export interface IdleReaperDeps {
  sessions(): HubSession[]
  session(key: string): HubSession | undefined
  closeMinutes: number
  warnMinutes: number
  isKeptOpen(s: HubSession): Promise<boolean>
  isDetached(s: HubSession): Promise<boolean>
  stopIfDetached(s: HubSession): Promise<boolean>
  clock: Clock
  send(s: HubSession, code: NoticeCode, params?: NoticeParams, buttons?: boolean): Promise<string | undefined>
  edit(messageId: string, code: NoticeCode, params?: NoticeParams): Promise<void>
  markClosed(s: HubSession): Promise<void>
  onError(e: unknown): void
}

interface Warning {
  activeAt: number
  at: number
  messageId: string | undefined
}

const activeOf = (s: HubSession): number => s.activeAt ?? s.lastSeen

export class IdleReaper {
  private handle: unknown
  private running = false
  private readonly warned = new Map<string, Warning>()

  constructor(private readonly deps: IdleReaperDeps) {}

  start(): void {
    if (this.running) return
    this.running = true
    this.schedule()
  }

  stop(): void {
    this.running = false
    if (this.handle !== undefined) this.deps.clock.clearTimeout(this.handle)
    this.handle = undefined
  }

  takeWarning(key: string): string | undefined {
    const warning = this.warned.get(key)
    this.warned.delete(key)
    return warning?.messageId
  }

  async sweep(): Promise<void> {
    await this.dropStale()
    for (const s of this.deps.sessions()) {
      try {
        await this.check(s)
      } catch (e) {
        this.deps.onError(e)
      }
    }
  }

  private async dropStale(): Promise<void> {
    for (const [key, w] of [...this.warned]) {
      const s = this.deps.session(key)
      if (s !== undefined && (await this.candidate(s)) && activeOf(s) === w.activeAt) continue
      this.warned.delete(key)
      if (s !== undefined && (await this.deps.isKeptOpen(s))) continue
      await this.unbutton(w, 'idle_cancelled')
    }
  }

  private async check(s: HubSession): Promise<void> {
    if (!(await this.candidate(s))) return
    const { warnMinutes, closeMinutes, clock } = this.deps
    const w = this.warned.get(s.key)
    if (w === undefined) {
      const now = clock.now()
      if (now - activeOf(s) < (closeMinutes - warnMinutes) * 60_000) return
      if (!(await this.deps.isDetached(s))) return
      const messageId = await this.deps.send(s, 'idle_warning', { minutes: warnMinutes }, true)
      this.warned.set(s.key, { activeAt: activeOf(s), at: now, messageId })
      return
    }
    const live = this.deps.session(s.key)
    if (live === undefined || !(await this.candidate(live)) || activeOf(live) !== w.activeAt || !this.due(w, live)) return
    if (!(await this.deps.stopIfDetached(s))) return
    this.warned.delete(s.key)
    await this.unbutton(w, 'idle_warning', { minutes: warnMinutes })
    await this.deps.send(s, 'idle_closed')
    await this.deps.markClosed(s)
  }

  private async candidate(s: HubSession): Promise<boolean> {
    return s.connected && s.status === 'idle' && !(await this.deps.isKeptOpen(s))
  }

  private due(w: Warning, s: HubSession): boolean {
    const now = this.deps.clock.now()
    return now - activeOf(s) >= this.deps.closeMinutes * 60_000 && now - w.at >= this.deps.warnMinutes * 60_000
  }

  private async unbutton(w: Warning, code: NoticeCode, params?: NoticeParams): Promise<void> {
    if (w.messageId === undefined) return
    try {
      await this.deps.edit(w.messageId, code, params)
    } catch (e) {
      this.deps.onError(e)
    }
  }

  private schedule(): void {
    this.handle = this.deps.clock.setTimeout(() => {
      this.handle = undefined
      if (!this.running) return
      this.sweep()
        .catch((e: unknown) => {
          this.deps.onError(e)
        })
        .finally(() => {
          if (this.running) this.schedule()
        })
    }, IDLE_SWEEP_MS)
  }
}

export function createIdleReaper(deps: ControlDeps): IdleReaper | undefined {
  const { idle } = deps.config
  if (idle === undefined) return undefined
  const { links, directory, records, store } = deps
  const live = (key: string): HubSession | undefined => {
    const s = directory.get(key)
    return s === undefined || directory.isStale(s) ? undefined : s
  }
  const hasTerminal = (s: HubSession): boolean => links.capabilitiesOf(s.machineId, s.provider).terminal
  return new IdleReaper({
    sessions: () =>
      directory
        .list()
        .filter((s) => links.isOnline(s.machineId))
        .map((s) => ({ ...s })),
    session: live,
    closeMinutes: idle.closeMinutes,
    warnMinutes: idle.warnMinutes,
    isKeptOpen: async (s) => {
      if (s.conversationId === undefined) return false
      if (await store.settings.isKeptOpen(s.conversationId)) return true
      return store.alarms.keepsOpen(chainBack(await store.conversations.list(), s.conversationId))
    },
    isDetached: async (s) => !hasTerminal(s) || (await links.command(s.machineId, 'isDetached', { tag: s.tag })).detached,
    stopIfDetached: async (s) =>
      hasTerminal(s)
        ? (await links.command(s.machineId, 'stopIfDetached', { tag: s.tag })).stopped
        : (await links.command(s.machineId, 'close', { tag: s.tag })).closed,
    clock: deps.clock,
    send: async (s, code, params, buttons) => {
      const conversationId = s.conversationId
      if (conversationId === undefined) return undefined
      const row =
        buttons === true
          ? [
              [records.button({ type: 'session.keepOpen', conversationId }, { code: 'button_keep_open' })],
              [records.button({ type: 'session.close', conversationId, confirm: false }, { code: 'button_stop' })],
            ]
          : undefined
      const message = await records.createMessage({
        conversationId,
        author: { kind: 'system' },
        blocks: [noticeBlock(code, params)],
        ...(row === undefined ? {} : { actions: row }),
        notify: false,
      })
      return message.id
    },
    edit: async (messageId, code, params) => {
      await records.updateMessage(messageId, { blocks: [noticeBlock(code, params)], actions: [] })
    },
    markClosed: async (s) => {
      if (s.conversationId !== undefined) await records.closeConversation(s.conversationId)
    },
    onError: deps.log('idle'),
  })
}

export function keepOpenAction(deps: ControlDeps, reaper: IdleReaper | undefined): ActionHandler<'session.keepOpen'> {
  return async (action) => {
    const conversation = await deps.store.conversations.get(action.conversationId)
    if (conversation?.kind !== 'session') return refuse('action_stale')
    await deps.store.settings.keepOpen(conversation.id)
    const s = deps.directory.byConversation(conversation.id)
    const warning = s === undefined ? undefined : reaper?.takeWarning(s.key)
    if (warning === undefined) await inConversation(deps, conversation.id, 'kept_open')
    else await deps.records.updateMessage(warning, { blocks: [noticeBlock('kept_open')], actions: [] })
    return OK
  }
}
