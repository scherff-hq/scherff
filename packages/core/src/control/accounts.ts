import { createDismissable } from './dismiss'
import type { ProviderAccount } from '@scherff/protocol'
import type { ActionButton, Conversation, IntentResult } from '@scherff/sdk'
import { connectionRefusal } from '../handoff/connection-refusal'
import type { HandoffTranscripts } from '../handoff/handoff-steps'
import { failureOf, liveSession, OK, refuse } from '../input/common'
import type { ActionHandler, Refusal } from '../input/common'
import { DEFAULT_PROVIDER } from '../providers'
import type { HubSession } from '../sessions/directory'
import type { Machine } from '../wire/machine-registry'
import { noticeBlock } from './chat'
import { accountLabel, forgetAccount, inConversation, isRefusal, rememberAccount, target } from './common'
import { forgetModel } from './models'
import type { ControlDeps } from './common'
import type { GoneWaiters } from './gone'
import type { Launch } from './launch'
import { resumeName } from '../sessions/titles'

interface SwitchTarget {
  conversation: Conversation
  machine: Machine
  sessionId: string
  cwd: string
  provider: string
  list: ProviderAccount[]
  live: HubSession | undefined
}

export class AccountSwitch {
  constructor(
    private readonly deps: ControlDeps,
    private readonly launch: Launch,
    private readonly gone: GoneWaiters,
    private readonly transcripts: Pick<HandoffTranscripts, 'store'>,
  ) {}

  action(): ActionHandler<'session.switchAccount'> {
    return async (action) => {
      const found = await this.resolve(action.conversationId)
      if ('ok' in found) return found
      const { conversation, list, live, sessionId } = found
      const current = live?.account ?? this.deps.directory.accountOf(sessionId) ?? list.find((a) => a.isDefault)?.id
      if (action.accountId === undefined) return this.pick(conversation, list, current)
      const account = list.find((a) => a.id === action.accountId)
      if (account === undefined || account.id === current) return refuse('action_stale')
      if (this.launch.switching.has(sessionId) || this.launch.isLaunching(`res:${sessionId}`)) return OK
      return this.run(found, account, current, action.force === true)
    }
  }

  private async resolve(conversationId: string): Promise<SwitchTarget | Refusal> {
    const { store, directory, links } = this.deps
    const conversation = await store.conversations.get(conversationId)
    if (conversation?.kind !== 'session') return refuse('action_stale')
    const provider = conversation.provider ?? DEFAULT_PROVIDER
    const { machineId, sessionId, cwd } = conversation
    if (!links.capabilitiesOf(machineId ?? '', provider).accounts) return refuse('not_supported', { provider })
    if (machineId === undefined || sessionId === undefined || cwd === undefined) return refuse('action_stale')
    const machine = await target(this.deps, machineId)
    if (isRefusal(machine)) return machine
    return { conversation, machine, sessionId, cwd, provider, list: links.accounts(machineId, provider), live: liveSession(directory, conversation.id) }
  }

  private async pick(conversation: Conversation, list: ProviderAccount[], current: string | undefined): Promise<IntentResult> {
    const others = list.filter((a) => a.id !== current)
    if (others.length === 0) return refuse('action_stale')
    const rows: ActionButton[][] = others.map((a) => [
      this.deps.records.button({ type: 'session.switchAccount', conversationId: conversation.id, accountId: a.id }, { text: accountLabel(a) }),
    ])
    await createDismissable(this.deps.records, conversation.id, [noticeBlock('switch_pick')], rows)
    return OK
  }

  private async run(t: SwitchTarget, account: ProviderAccount, previous: string | undefined, force: boolean): Promise<IntentResult> {
    const { live, sessionId, conversation } = t
    const label = accountLabel(account)
    const unfit = await connectionRefusal(this.transcripts, account, t.machine.id, sessionId)
    if (unfit !== undefined) return unfit
    if (live !== undefined) {
      const stopped = await this.stop(t, live, account, force)
      if (stopped !== undefined) return stopped
    }
    await rememberAccount(this.deps, t.machine.id, account, t.provider)
    this.launch.run(
      t.machine,
      `res:${sessionId}`,
      t.cwd,
      async () => {
        const reopen = (accountId: string) =>
          this.deps.links.command(t.machine.id, 'resume', { cwd: t.cwd, provider: t.provider, sessionId, accountId, ...resumeName(conversation) })
        try {
          await reopen(account.id)
        } catch (e) {
          if (live !== undefined && previous !== undefined) await reopen(previous).catch(this.deps.log('control'))
          throw e
        }
        await this.deps.directory.setAccount(sessionId, account.id)
      },
      { sessionId, gated: false, report: conversation.id, provider: t.provider, accountId: account.id },
    )
    this.launch.switching.delete(sessionId)
    await inConversation(this.deps, conversation.id, 'switching', { account: label })
    return OK
  }

  private async stop(t: SwitchTarget, live: HubSession, account: ProviderAccount, force: boolean): Promise<IntentResult | undefined> {
    const { links, directory, log } = this.deps
    const hosted = await links
      .command(t.machine.id, 'isHosted', live.pid === undefined ? { tag: live.tag } : { tag: live.tag, pid: live.pid })
      .catch((e: unknown) => failureOf(e, log('control')))
    if ('ok' in hosted) return hosted
    if (!hosted.hosted) return refuse('close_in_terminal')
    if (!force && live.status !== 'idle') return this.askForce(t, account)
    this.launch.switching.add(t.sessionId)
    try {
      await links.command(t.machine.id, 'stop', { tag: live.tag })
      await this.gone.wait(live.key, directory.get(live.key)?.connected === true)
    } catch (e) {
      this.launch.switching.delete(t.sessionId)
      log('control')(e)
      return refuse('stop_failed')
    }
    return undefined
  }

  private async askForce(t: SwitchTarget, account: ProviderAccount): Promise<IntentResult> {
    const button = this.deps.records.button(
      { type: 'session.switchAccount', conversationId: t.conversation.id, accountId: account.id, force: true },
      { code: 'button_switch_anyway' },
    )
    await this.deps.records.createMessage({
      conversationId: t.conversation.id,
      author: { kind: 'system' },
      blocks: [noticeBlock('switch_busy', { account: accountLabel(account) })],
      actions: [[button]],
      notify: false,
    })
    return OK
  }
}

function inUse(deps: ControlDeps, machineId: string, accountId: string): boolean {
  const { directory } = deps
  return directory
    .list()
    .some(
      (s) =>
        s.connected &&
        s.status !== 'ended' &&
        s.machineId === machineId &&
        (s.account === accountId || (s.sessionId !== undefined && directory.accountOf(s.sessionId) === accountId)),
    )
}

export function removeAction(deps: ControlDeps): ActionHandler<'account.remove'> {
  return async (action) => {
    if (!deps.links.capabilitiesOf(action.machineId, action.provider).accounts) return refuse('not_supported', { provider: action.provider })
    const machine = await target(deps, action.machineId)
    if (isRefusal(machine)) return machine
    const account = deps.links.accounts(machine.id, action.provider).find((a) => a.id === action.accountId)
    if (account === undefined || account.isDefault) return refuse('action_stale')
    if (account.api?.hub === true) return refuse('connection_unknown')
    if (!action.confirm) {
      const yes = deps.records.button({ ...action, confirm: true }, { code: 'button_remove' })
      await deps.chat.say([noticeBlock('remove_confirm', { account: accountLabel(account) })], { actions: [[yes]] })
      return OK
    }
    if (inUse(deps, machine.id, account.id)) return refuse('close_sessions_first')
    const reply = await deps.links.command(machine.id, 'accountRemove', { accountId: account.id }).catch((e: unknown) => failureOf(e, deps.log('control')))
    if ('ok' in reply) return reply
    if (reply.result === 'logout_failed') return refuse('logout_failed')
    if (reply.result === 'missing') return refuse('action_stale')
    await forgetAccount(deps, machine.id, account.id, action.provider)
    await forgetModel(deps, machine.id, action.provider, account.id)
    deps.refresh()
    return OK
  }
}
