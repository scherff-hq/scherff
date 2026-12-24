import type { HookEvent, PermissionOption, PermissionRequest } from '@scherff/protocol'
import { isSubagentEvent } from '@scherff/protocol'
import type { IntentResult, NoticeCode, Ulid } from '@scherff/sdk'
import { failureOf, OK, refuse } from '../input/common'
import { hubKey } from '../sessions/directory'
import type { HubSession } from '../sessions/directory'
import { newUlid } from '../util/ulid'
import { DEFAULT_PROVIDER, sendsPermissionOptions } from '../providers'
import { inSerial, isLoud, noticeIn, sessionMessage } from './common'
import type { InteractDeps } from './common'
import { GUARDED_TOOL } from './guard'
import type { PermissionGuard } from './guard'
import type { InteractionStore, PermissionEntry } from './interaction-store'

export const PREVIEW_LIMIT = 3000

const SHOWN_KINDS: ReadonlySet<string> = new Set(['allow_once', 'reject_once'])

export const shownOptions = (options: readonly PermissionOption[] | undefined): PermissionOption[] => (options ?? []).filter((o) => SHOWN_KINDS.has(o.kind))

const offersRejectOnce = (options: readonly PermissionOption[]): boolean => shownOptions(options).some((o) => o.kind === 'reject_once')

const allowOnceOf = (options: readonly PermissionOption[] | undefined): PermissionOption | undefined => options?.find((o) => o.kind === 'allow_once')

const TURN_HOOKS: ReadonlySet<string> = new Set(['UserPromptSubmit', 'Stop', 'StopFailure'])

const toolCall = (hook: HookEvent): string => `${hook.tool_name ?? ''}\n${JSON.stringify(hook.tool_input ?? null)}`

type Closed = 'closed' | 'allowed' | 'denied'

function allowOnceChoice(p: PermissionEntry): Choice | undefined {
  const option = allowOnceOf(p.data.options)
  return option === undefined ? undefined : { behavior: 'allow', option }
}

interface Choice {
  behavior: 'allow' | 'deny'
  option?: PermissionOption
}

function settledBy(hook: HookEvent, p: PermissionEntry): boolean {
  if (!isSubagentEvent(hook) && TURN_HOOKS.has(hook.hook_event_name)) return true
  return hook.hook_event_name === 'PostToolUse' && p.data.call !== undefined && p.data.call === toolCall(hook)
}

export class Permissions {
  private readonly calls = new Map<string, string>()
  private readonly started = new Map<string, HookEvent[]>()
  private changed: (() => void) | undefined

  constructor(
    private readonly deps: InteractDeps,
    private readonly interactions: InteractionStore,
    private readonly guard?: Pick<PermissionGuard, 'decide'>,
  ) {}

  onRequest(s: HubSession, request: PermissionRequest): Promise<void> {
    return this.deps.serial(s.key, () => this.post(s, request))
  }

  async onHook(s: HubSession, hook: HookEvent): Promise<void> {
    if (hook.hook_event_name === 'PermissionRequest' && hook.tool_name !== undefined) await this.remember(s, hook, hook.tool_name)
    this.note(s, hook)
    const name = hook.hook_event_name
    if ((name !== 'PostToolUse' && !TURN_HOOKS.has(name)) || !this.interactions.has(s.key)) return
    await this.deps.serial(s.key, async () => {
      for (const p of await this.interactions.permissionsOf(s.machineId, s.tag)) {
        if (settledBy(hook, p)) await this.finish(p, 'closed', 'answered_in_terminal')
      }
    })
  }

  verdict(permissionId: string, verdict: 'allow' | 'deny'): Promise<IntentResult> {
    return this.answer(permissionId, (p) => {
      const { options } = p.data
      if (options === undefined) return { behavior: verdict }
      return verdict === 'deny' && !offersRejectOnce(options) ? { behavior: 'deny' } : undefined
    })
  }

  choose(permissionId: string, optionId: string): Promise<IntentResult> {
    return this.answer(permissionId, (p) => {
      const option = shownOptions(p.data.options).find((o) => o.optionId === optionId)
      return option === undefined ? undefined : { behavior: option.kind === 'allow_once' ? 'allow' : 'deny', option }
    })
  }

  onAutoAcceptChange(listener: () => void): void {
    this.changed = listener
  }

  async always(permissionId: string): Promise<IntentResult> {
    const found = await this.interactions.permission(permissionId)
    const result = await this.answer(permissionId, allowOnceChoice)
    if (found !== undefined && result.ok) await this.apply(found.conversationId, true)
    return result
  }

  async setAutoAccept(conversationId: Ulid, on: boolean): Promise<IntentResult> {
    const conversation = await this.deps.store.conversations.get(conversationId)
    if (conversation?.kind !== 'session') return refuse('action_stale')
    const provider = conversation.provider ?? DEFAULT_PROVIDER
    if (!sendsPermissionOptions(provider)) return refuse('not_supported', { provider })
    await this.apply(conversationId, on)
    return OK
  }

  private async apply(conversationId: Ulid, on: boolean): Promise<void> {
    const { settings } = this.deps.store
    if ((await settings.autoAccept(conversationId)) !== on) {
      await settings.setAutoAccept(conversationId, on)
      const off = this.deps.records.button({ type: 'session.autoAccept', conversationId, on: false }, { code: 'button_auto_accept_off' })
      if (on) await noticeIn(this.deps, conversationId, 'auto_accept_on', [[off]])
      else await noticeIn(this.deps, conversationId, 'auto_accept_off')
      this.changed?.()
    }
    if (on) await this.answerOpen(conversationId)
  }

  private async answerOpen(conversationId: Ulid): Promise<void> {
    const s = this.deps.directory.byConversation(conversationId)
    if (s === undefined) return
    for (const p of await this.interactions.permissionsOf(s.machineId, s.tag)) await this.answer(p.id, allowOnceChoice)
  }

  private async autoAllow(s: HubSession, conversationId: Ulid, request: PermissionRequest): Promise<boolean> {
    const option = allowOnceOf(request.options)
    if (option === undefined || !(await this.deps.store.settings.autoAccept(conversationId))) return false
    try {
      await this.deps.command(s.machineId, 'verdict', { tag: s.tag, requestId: request.request_id, behavior: 'allow', optionId: option.optionId })
    } catch (e) {
      this.deps.log('interact')(e)
      return false
    }
    this.deps.directory.markBusy(s.key)
    this.calls.delete(s.key)
    return true
  }

  async closeAll(s: HubSession, note: NoticeCode): Promise<void> {
    this.started.delete(s.key)
    await this.deps.serial(s.key, async () => {
      for (const p of await this.interactions.permissionsOf(s.machineId, s.tag)) await this.finish(p, 'closed', note)
    })
  }

  async closeById(id: string, note: NoticeCode): Promise<void> {
    const p = await this.interactions.permission(id)
    if (p !== undefined) await this.finish(p, 'closed', note)
  }

  private async answer(permissionId: string, pick: (p: PermissionEntry) => Choice | undefined): Promise<IntentResult> {
    const found = await this.interactions.permission(permissionId)
    if (found === undefined) return refuse('action_stale')
    const key = hubKey(found.machineId, found.tag)
    return inSerial(this.deps, key, async () => {
      const p = await this.interactions.permission(permissionId)
      const choice = p === undefined ? undefined : pick(p)
      if (p === undefined || choice === undefined) return refuse('action_stale')
      const { behavior, option } = choice
      try {
        await this.deps.command(p.machineId, 'verdict', {
          tag: p.tag,
          requestId: p.data.requestId,
          behavior,
          ...(option === undefined ? {} : { optionId: option.optionId }),
        })
      } catch (e) {
        return failureOf(e, this.deps.log('interact'))
      }
      this.deps.directory.markBusy(key)
      const result = behavior === 'allow' ? 'allowed' : 'denied'
      await this.finish(p, result, result, option?.name)
      return OK
    })
  }

  private note(s: HubSession, hook: HookEvent): void {
    const kept = this.started.get(s.key) ?? []
    if (hook.hook_event_name === 'PreToolUse' && hook.tool_name === GUARDED_TOOL) this.started.set(s.key, [...kept, hook])
    if (kept.length === 0) return
    if (!isSubagentEvent(hook) && TURN_HOOKS.has(hook.hook_event_name)) this.started.delete(s.key)
    else if (hook.hook_event_name === 'PostToolUse') {
      const done = toolCall(hook)
      this.started.set(
        s.key,
        kept.filter((call) => toolCall(call) !== done),
      )
    }
  }

  private async guarded(s: HubSession, request: PermissionRequest): Promise<'allowed' | 'denied' | undefined> {
    if (this.guard === undefined || request.options !== undefined) return undefined
    const inputs = (this.started.get(s.key) ?? []).map((hook) => hook.tool_input)
    const decision = await this.guard.decide(s, request, inputs)
    if (decision === 'ask') return undefined
    try {
      await this.deps.command(s.machineId, 'verdict', { tag: s.tag, requestId: request.request_id, behavior: decision })
    } catch (e) {
      this.deps.log('interact')(e)
      return undefined
    }
    this.deps.directory.markBusy(s.key)
    return decision === 'allow' ? 'allowed' : 'denied'
  }

  private async remember(s: HubSession, hook: HookEvent, tool: string): Promise<void> {
    const call = toolCall(hook)
    this.calls.set(s.key, call)
    if (!this.interactions.has(s.key)) return
    await this.deps.serial(s.key, async () => {
      for (const p of await this.interactions.permissionsOf(s.machineId, s.tag)) {
        if (p.data.tool !== tool) continue
        await this.interactions.savePermission({ ...p, data: { ...p.data, call } })
      }
    })
  }

  private async post(s: HubSession, request: PermissionRequest): Promise<void> {
    const { conversationId } = s
    if (conversationId === undefined || this.deps.directory.isStale(s)) return
    const open = await this.interactions.permissionsOf(s.machineId, s.tag)
    if (open.some((p) => p.data.requestId === request.request_id)) return
    const call = this.calls.get(s.key)
    if (request.options === undefined) for (const p of open) await this.finish(p, 'closed', 'answered_in_terminal')
    if (await this.autoAllow(s, conversationId, request)) return
    const entry: PermissionEntry = {
      id: newUlid(this.deps.clock.now()),
      machineId: s.machineId,
      tag: s.tag,
      conversationId,
      state: 'open',
      createdAt: this.deps.clock.now(),
      data: {
        requestId: request.request_id,
        tool: request.tool_name,
        description: request.description,
        preview: request.input_preview.slice(0, PREVIEW_LIMIT),
        ...(call?.startsWith(`${request.tool_name}\n`) === true ? { call } : {}),
        ...(request.options === undefined ? {} : { options: request.options }),
      },
    }
    const decided = await this.guarded(s, request)
    if (decided !== undefined) {
      this.calls.delete(s.key)
      await sessionMessage(this.deps, conversationId, [this.block(entry, decided, `guard_${decided}`)], [], false)
      return
    }
    await this.interactions.addPermission(entry)
    const buttons = this.buttons(entry)
    const messageId = await sessionMessage(this.deps, conversationId, [this.block(entry, 'open')], [buttons], await isLoud(this.deps))
    await this.interactions.savePermission({ ...entry, data: { ...entry.data, messageId } })
  }

  private buttons(entry: PermissionEntry) {
    const { records } = this.deps
    const { options } = entry.data
    const deny = records.button({ type: 'permission.verdict', permissionId: entry.id, verdict: 'deny' }, { code: 'button_deny' })
    if (options === undefined) return [records.button({ type: 'permission.verdict', permissionId: entry.id, verdict: 'allow' }, { code: 'button_allow' }), deny]
    const chosen = shownOptions(options).map((o) =>
      records.button({ type: 'permission.choose', permissionId: entry.id, optionId: o.optionId }, { text: o.name }),
    )
    const decided = offersRejectOnce(options) ? chosen : [...chosen, deny]
    if (allowOnceOf(options) === undefined) return decided
    return [...decided, records.button({ type: 'permission.always', permissionId: entry.id }, { code: 'button_always_accept' })]
  }

  private block(p: PermissionEntry, state: 'open' | Closed, note?: NoticeCode, chosen?: string) {
    const { tool, description, preview } = p.data
    const shown = shownOptions(p.data.options)
    return {
      type: 'permission' as const,
      permissionId: p.id,
      tool,
      description,
      preview,
      state,
      ...(note === undefined ? {} : { note }),
      ...(shown.length === 0 ? {} : { options: shown }),
      ...(chosen === undefined ? {} : { chosen }),
    }
  }

  private async finish(p: PermissionEntry, state: Closed, note: NoticeCode, chosen?: string): Promise<void> {
    await this.interactions.remove(p)
    this.calls.delete(hubKey(p.machineId, p.tag))
    if (p.data.messageId === undefined) return
    await this.deps.records.updateMessage(p.data.messageId, { blocks: [this.block(p, state, note, chosen)], actions: [] })
  }
}
