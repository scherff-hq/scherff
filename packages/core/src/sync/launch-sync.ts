import { randomUUID } from 'node:crypto'
import type { Ulid } from '@scherff/sdk'
import { noticeBlock } from '../control/chat'
import { isRefusal, target } from '../control/common'
import type { ControlDeps } from '../control/common'
import type { Launch, LaunchRequest } from '../control/launch'
import type { FlowExtension } from '../flow/session-flow'
import { OK, refuse } from '../input/common'
import type { ActionHandler } from '../input/common'
import { favoriteRepoAt } from './paths'
import type { HubSync } from './hub-sync'
import type { SyncChoice, SyncNotice, SyncOutcome } from './sync-notices'

export const SYNC_PENDING_TTL_MS = 600_000

interface Pending {
  request: LaunchRequest
  machine: string
  messageId?: Ulid
  at: number
}

interface Line {
  notices: SyncNotice[]
  at: number
}

export class LaunchSync {
  private readonly lines = new Map<string, Line>()
  private readonly choices = new Map<string, Pending>()

  constructor(
    private readonly deps: ControlDeps,
    private readonly sync: HubSync,
    private readonly launch: Launch,
  ) {}

  readonly gate = async (request: LaunchRequest): Promise<void> => {
    const remote = await this.remoteFor(request)
    if (remote === undefined) return request.start()
    const outcome = await this.run(request, remote, undefined)
    if (outcome.kind === 'choice') return this.offer(request, outcome.machine)
    await this.after(request, outcome)
  }

  extension(): FlowExtension {
    return {
      onHook: async (s) => {
        if (this.lines.size === 0 || s.status === 'ended' || s.conversationId === undefined) return undefined
        this.sweep()
        const keys = [s.sessionId === undefined ? undefined : `res:${s.sessionId}`, `new:${s.machineId}:${s.cwd}`]
        const key = keys.find((k): k is string => k !== undefined && this.lines.has(k))
        const line = key === undefined ? undefined : this.lines.get(key)
        if (key === undefined || line === undefined) return undefined
        this.lines.delete(key)
        await this.deps.records.createMessage({
          conversationId: s.conversationId,
          author: { kind: 'system' },
          blocks: line.notices.map((n) => noticeBlock(n.code, n.params)),
          notify: false,
        })
        return undefined
      },
    }
  }

  choose(): ActionHandler<'sync.choose'> {
    return async (action) => {
      const pending = this.choices.get(action.token)
      if (pending === undefined) return refuse('action_stale')
      if (pending.at < this.deps.clock.now() - SYNC_PENDING_TTL_MS) {
        this.choices.delete(action.token)
        await this.show(pending, noticeBlock('sync_expired'))
        return refuse('action_stale')
      }
      const { request } = pending
      if (this.launch.isLaunching(request.key)) return refuse('not_ready')
      const machine = await target(this.deps, request.machineId)
      if (isRefusal(machine)) return machine
      this.choices.delete(action.token)
      this.launch.run(machine, request.key, request.cwd, () => this.resume(request, action.choice), {
        gated: false,
        ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
      })
      const picked = action.choice === 'local' ? noticeBlock('sync_keepLocal') : noticeBlock('sync_takeRemote', { machine: pending.machine })
      await this.show(pending, picked)
      return OK
    }
  }

  private async resume(request: LaunchRequest, choice: SyncChoice): Promise<void> {
    const remote = await this.remoteFor(request)
    const outcome: SyncOutcome = remote === undefined ? { kind: 'none' } : await this.run(request, remote, choice)
    await this.after(request, outcome)
  }

  private async remoteFor(request: LaunchRequest): Promise<string | undefined> {
    const { config, store, links, directory } = this.deps
    if (config.syncTimeoutSeconds === undefined || !(await store.settings.syncOn())) return undefined
    const favorite = favoriteRepoAt(links.favorites(request.machineId), request.cwd)
    if (favorite !== undefined || request.sessionId === undefined) return favorite
    return directory.remoteAt(request.machineId, request.cwd)
  }

  private async run(request: LaunchRequest, remote: string, choice: SyncChoice | undefined): Promise<SyncOutcome> {
    try {
      return await this.sync.sync(request.machineId, request.cwd, remote, choice, request.sessionId)
    } catch (e) {
      this.deps.log('sync')(e)
      return { kind: 'none' }
    }
  }

  private async after(request: LaunchRequest, outcome: SyncOutcome): Promise<void> {
    if (outcome.kind === 'pulled' || outcome.kind === 'kept') {
      this.sweep()
      this.lines.set(request.key, { notices: outcome.notices, at: this.deps.clock.now() })
      await this.deps.chat.say(outcome.notices.map((n) => noticeBlock(n.code, n.params))).catch(this.deps.log('sync'))
    }
    try {
      await request.start()
    } catch (e) {
      this.lines.delete(request.key)
      throw e
    }
  }

  private async offer(request: LaunchRequest, machine: string): Promise<void> {
    const { records, chat, clock } = this.deps
    this.sweep()
    const token = randomUUID()
    const pending: Pending = { request, machine, at: clock.now() }
    this.choices.set(token, pending)
    const keep = records.button({ type: 'sync.choose', token, choice: 'local' }, { code: 'sync_keepLocal' })
    const take = records.button({ type: 'sync.choose', token, choice: 'remote' }, { code: 'sync_takeRemote', params: { machine } })
    const message = await chat.say([noticeBlock('sync_choice', { machine })], { actions: [[keep], [take]], notify: true })
    pending.messageId = message.id
  }

  private async show(pending: Pending, block: ReturnType<typeof noticeBlock>): Promise<void> {
    if (pending.messageId === undefined) return
    await this.deps.records.updateMessage(pending.messageId, { blocks: [block], actions: [] })
  }

  private sweep(): void {
    const stale = this.deps.clock.now() - SYNC_PENDING_TTL_MS
    for (const [key, line] of [...this.lines]) if (line.at < stale) this.lines.delete(key)
    for (const [token, pending] of [...this.choices]) if (pending.at < stale) this.choices.delete(token)
  }
}
