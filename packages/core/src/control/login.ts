import type { LoginResult } from '@scherff/protocol'
import type { Conversation, IntentResult, NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import { failureOf, OK, refuse } from '../input/common'
import type { ActionHandler, Refusal } from '../input/common'
import { DEFAULT_PROVIDER } from '../providers'
import { noticeBlock } from './chat'
import { isRefusal, target } from './common'
import type { ControlDeps } from './common'

interface Flow {
  provider: string
  key?: string
  awaiting: boolean
  messageId?: Ulid
}

type LoginEvent = { kind: 'url'; url: string } | { kind: 'done'; result: LoginResult }

function resultNotice(result: LoginResult): { code: NoticeCode; params?: NoticeParams } {
  switch (result.kind) {
    case 'saved':
      return { code: 'account_saved', params: { email: result.email } }
    case 'duplicate':
      return { code: 'account_duplicate', params: { email: result.email } }
    case 'cancelled':
      return { code: 'login_cancelled' }
    case 'failed':
      return { code: 'login_failed' }
  }
}

const stripped = (text: string): string => text.replace(/\s+/g, '')

export class Login {
  private readonly flows = new Map<string, Flow>()
  private readonly dropped = new Map<string, Flow>()
  private events: Promise<void> = Promise.resolve()

  constructor(private readonly deps: ControlDeps) {}

  start(): ActionHandler<'account.loginStart'> {
    return async (action) => {
      const guard = await this.guard(action.machineId, action.provider)
      if (guard !== undefined) return guard
      const previous = this.flows.get(action.machineId) ?? this.dropped.get(action.machineId)
      this.dropped.delete(action.machineId)
      const flow: Flow = { provider: action.provider, awaiting: false }
      this.flows.set(action.machineId, flow)
      const reply = await this.deps.links.command(action.machineId, 'loginStart', {}).catch((e: unknown) => failureOf(e, this.deps.log('login')))
      if ('ok' in reply) {
        this.restore(action.machineId, flow, previous)
        return reply
      }
      if (this.flows.get(action.machineId) === flow) {
        if (reply.key !== undefined) flow.key = reply.key
        if (!reply.started && previous !== undefined) {
          flow.awaiting = previous.awaiting
          if (previous.messageId !== undefined) flow.messageId = previous.messageId
        }
      }
      if (!reply.started) await this.busy(action.machineId, action.provider, flow.key)
      return OK
    }
  }

  code(): ActionHandler<'account.loginCode'> {
    return async (action) => {
      const guard = await this.guard(action.machineId, action.provider)
      if (guard !== undefined) return guard
      const flow = this.flows.get(action.machineId)
      const code = stripped(action.code)
      if (flow?.awaiting !== true) return refuse('login_gone')
      if (code === '') return refuse('action_stale')
      return this.submit(action.machineId, flow, code)
    }
  }

  cancel(): ActionHandler<'account.loginCancel'> {
    return async (action) => {
      const guard = await this.guard(action.machineId, action.provider)
      if (guard !== undefined) return guard
      const reply = await this.deps.links
        .command(action.machineId, 'loginCancel', action.key === undefined ? {} : { key: action.key })
        .catch((e: unknown) => failureOf(e, this.deps.log('login')))
      if ('ok' in reply) return reply
      if (!reply.cancelled) return refuse('login_gone')
      const flow = this.flows.get(action.machineId)
      const known = flow !== undefined && (action.key === undefined || flow.key === action.key)
      if (!known) await this.deps.chat.notice('login_cancelled', undefined, { notify: true })
      return OK
    }
  }

  async secret(conversation: Conversation, text: string): Promise<IntentResult | undefined> {
    if (conversation.kind !== 'control') return undefined
    const entry = [...this.flows].find(([, flow]) => flow.awaiting)
    if (entry === undefined) return undefined
    const [machineId, flow] = entry
    return await this.submit(machineId, flow, stripped(text))
  }

  onEvent(machineId: string, event: LoginEvent): Promise<void> {
    const run = this.events.then(() => this.handle(machineId, event))
    this.events = run.catch(() => undefined)
    return run
  }

  private async handle(machineId: string, event: LoginEvent): Promise<void> {
    const flow = this.flows.get(machineId) ?? this.recovered(machineId)
    this.dropped.delete(machineId)
    if (flow === undefined) return
    if (event.kind === 'url') {
      flow.awaiting = true
      const { records, chat } = this.deps
      if (flow.messageId !== undefined) await records.updateMessage(flow.messageId, { actions: [] })
      const actions =
        flow.key === undefined
          ? undefined
          : [[records.button({ type: 'account.loginCancel', machineId, provider: flow.provider, key: flow.key }, { code: 'button_login_cancel' })]]
      const message = await chat.say(
        [noticeBlock('login_link', { url: event.url, provider: flow.provider }), noticeBlock('paste_code')],
        actions === undefined ? {} : { actions },
      )
      flow.messageId = message.id
      return
    }
    this.flows.delete(machineId)
    if (flow.messageId !== undefined) await this.deps.records.updateMessage(flow.messageId, { actions: [] })
    const notice = resultNotice(event.result)
    await this.deps.chat.notice(notice.code, notice.params, { notify: true })
    this.deps.refresh()
  }

  gone(machineId: string): void {
    const flow = this.flows.get(machineId)
    if (flow === undefined) return
    this.flows.delete(machineId)
    this.dropped.set(machineId, flow)
  }

  private recovered(machineId: string): Flow | undefined {
    const flow = this.dropped.get(machineId)
    if (flow !== undefined) this.flows.set(machineId, flow)
    return flow
  }

  private async guard(machineId: string, provider: string): Promise<Refusal | undefined> {
    if (provider !== DEFAULT_PROVIDER || !this.deps.links.capabilitiesOf(machineId, provider).accounts) return refuse('not_supported', { provider })
    const machine = await target(this.deps, machineId)
    return isRefusal(machine) ? machine : undefined
  }

  private restore(machineId: string, flow: Flow, previous: Flow | undefined): void {
    if (this.flows.get(machineId) !== flow) return
    if (previous === undefined) this.flows.delete(machineId)
    else this.flows.set(machineId, previous)
  }

  private async busy(machineId: string, provider: string, key: string | undefined): Promise<void> {
    const { records, chat } = this.deps
    const actions =
      key === undefined ? {} : { actions: [[records.button({ type: 'account.loginCancel', machineId, provider, key }, { code: 'button_login_cancel' })]] }
    await chat.say([noticeBlock('login_busy')], actions)
  }

  private async submit(machineId: string, flow: Flow, code: string): Promise<IntentResult> {
    flow.awaiting = false
    const failed = await this.deps.links.command(machineId, 'loginCode', { code }).then(
      () => undefined,
      (e: unknown) => failureOf(e, this.deps.log('login')),
    )
    return failed ?? OK
  }
}
