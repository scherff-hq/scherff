import type { LoginFailureCode } from '@scherff/protocol'
import type { Conversation, IntentResult, NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import { failureOf, OK, refuse } from '../input/common'
import type { ActionHandler, Refusal } from '../input/common'
import { noticeBlock } from './chat'
import { isRefusal, settleLoginOffers, target } from './common'
import type { ControlDeps } from './common'

interface Flow {
  machineId: string
  provider: string
  awaiting: boolean
  add: boolean
  url?: string
  userCode?: string | undefined
  cards: Ulid[]
}

export type ProviderLoginEvent =
  { kind: 'prompt'; url: string; userCode?: string } | { kind: 'result'; ok: boolean; reason?: string; code?: LoginFailureCode; email?: string }

const FAILURE_NOTICES: Record<LoginFailureCode, NoticeCode> = { link_too_long: 'provider_login_link_too_long', duplicate: 'account_duplicate' }

const noticeFor = (flow: Flow, event: Result): NoticeCode => {
  const { ok, reason, code: failure, email } = event
  if (ok) return flow.add && email !== undefined ? 'account_saved' : 'provider_login_ok'
  if (failure !== undefined) return FAILURE_NOTICES[failure]
  return reason === undefined || reason === '' ? 'provider_login_failed' : 'provider_login_failed_reason'
}

type Result = Extract<ProviderLoginEvent, { kind: 'result' }>

const stripped = (text: string): string => text.replace(/\s+/g, '')

const keyOf = (machineId: string, provider: string): string => `${machineId}\u0000${provider}`

export class ProviderLogin {
  private readonly flows = new Map<string, Flow>()
  private readonly dropped = new Map<string, Flow>()
  private events: Promise<void> = Promise.resolve()

  constructor(private readonly deps: ControlDeps) {}

  start(): ActionHandler<'provider.login'> {
    return async (action) => {
      const guard = await this.guard(action.machineId, action.provider, action.add === true || action.accountId !== undefined)
      if (guard !== undefined) return guard
      const key = keyOf(action.machineId, action.provider)
      this.dropped.delete(key)
      const pending = this.flows.get(key)
      if (pending !== undefined) {
        await this.show(pending)
        return OK
      }
      const flow: Flow = { machineId: action.machineId, provider: action.provider, awaiting: false, add: action.add === true, cards: [] }
      this.flows.set(key, flow)
      try {
        await this.deps.links.command(action.machineId, 'providerLogin', {
          provider: action.provider,
          ...(action.accountId === undefined ? {} : { accountId: action.accountId }),
          ...(action.add === true ? { add: true as const } : {}),
        })
      } catch (e) {
        if (this.flows.get(key) === flow) this.flows.delete(key)
        return failureOf(e, this.deps.log('provider-login'))
      }
      return OK
    }
  }

  code(): ActionHandler<'provider.loginCode'> {
    return async (action) => {
      const guard = await this.guard(action.machineId, action.provider)
      if (guard !== undefined) return guard
      const flow = this.flows.get(keyOf(action.machineId, action.provider))
      const code = stripped(action.code)
      if (flow?.awaiting !== true) return refuse('login_gone')
      if (code === '') return refuse('action_stale')
      return this.submit(flow, code)
    }
  }

  async secret(conversation: Conversation, text: string): Promise<IntentResult | undefined> {
    if (conversation.kind !== 'control') return undefined
    const flow = [...this.flows.values()].find((candidate) => candidate.awaiting)
    if (flow === undefined) return undefined
    return await this.submit(flow, stripped(text))
  }

  onEvent(machineId: string, provider: string, event: ProviderLoginEvent): Promise<void> {
    const run = this.events.then(() => this.handle(machineId, provider, event))
    this.events = run.catch(() => undefined)
    return run
  }

  gone(machineId: string): void {
    for (const [key, flow] of this.flows)
      if (flow.machineId === machineId) {
        this.flows.delete(key)
        this.dropped.set(key, flow)
      }
  }

  private async handle(machineId: string, provider: string, event: ProviderLoginEvent): Promise<void> {
    const key = keyOf(machineId, provider)
    const flow = this.flows.get(key) ?? this.recovered(key)
    this.dropped.delete(key)
    if (flow === undefined) return
    if (event.kind === 'prompt') {
      flow.awaiting = event.userCode === undefined
      flow.url = event.url
      flow.userCode = event.userCode
      await this.show(flow)
      return
    }
    this.flows.delete(key)
    await this.finish(flow, event)
  }

  private recovered(key: string): Flow | undefined {
    const flow = this.dropped.get(key)
    if (flow !== undefined) this.flows.set(key, flow)
    return flow
  }

  private async show(flow: Flow): Promise<void> {
    if (flow.url === undefined) return
    const step = flow.userCode === undefined ? noticeBlock('paste_code') : noticeBlock('enter_code', { code: flow.userCode })
    const message = await this.deps.chat.say([noticeBlock('login_link', { url: flow.url, provider: flow.provider }), step])
    flow.cards.push(message.id)
  }

  private async finish(flow: Flow, event: Result): Promise<void> {
    const { records, chat, links } = this.deps
    const machine = (await this.deps.machines()).find((m) => m.id === flow.machineId)
    const params: NoticeParams = { provider: links.providerLabel(flow.machineId, flow.provider), machine: machine?.name ?? flow.machineId }
    const code = noticeFor(flow, event)
    const block = noticeBlock(code, this.paramsFor(code, params, event))
    const last = flow.cards.at(-1)
    for (const id of flow.cards.slice(0, -1)) await this.wipe(id)
    if (last === undefined) await chat.say([block], { notify: true })
    else await records.updateMessage(last, { blocks: [block], actions: [], notify: true })
    if (event.ok) await settleLoginOffers(this.deps, flow.machineId, flow.provider)
    this.deps.refresh()
  }

  private paramsFor(code: NoticeCode, params: NoticeParams, event: Result): NoticeParams {
    if ((code === 'account_saved' || code === 'account_duplicate') && event.email !== undefined) return { email: event.email }
    if (code === 'provider_login_failed_reason' && event.reason !== undefined) return { ...params, reason: event.reason }
    return params
  }

  private async guard(machineId: string, provider: string, account = false): Promise<Refusal | undefined> {
    const machine = await target(this.deps, machineId)
    if (isRefusal(machine)) return machine
    const capabilities = this.deps.links.capabilitiesOf(machineId, provider)
    return capabilities.login && (!account || capabilities.accounts) ? undefined : refuse('not_supported', { provider })
  }

  private async submit(flow: Flow, code: string): Promise<IntentResult> {
    flow.awaiting = false
    const failed = await this.deps.links.command(flow.machineId, 'providerLoginCode', { provider: flow.provider, code }).then(
      () => undefined,
      (e: unknown) => failureOf(e, this.deps.log('provider-login')),
    )
    if (failed !== undefined && this.flows.get(keyOf(flow.machineId, flow.provider)) === flow) flow.awaiting = true
    return failed ?? OK
  }

  private async wipe(messageId: Ulid): Promise<void> {
    await this.deps.records.updateMessage(messageId, { blocks: [] })
    await this.deps.records.deleteMessage(messageId)
  }
}
