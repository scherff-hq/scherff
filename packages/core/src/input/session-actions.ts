import type { SubagentSnapshot } from '@scherff/protocol'
import { liveSession, failureOf, inSerial, OK, refuse, say } from './common'
import type { ActionHandler, InputDeps } from './common'
import type { HeldQueue } from './held-queue'
import { DEFAULT_PROVIDER } from '../providers'
import { resumeName } from '../sessions/titles'

const emptySnapshot = (now: number): SubagentSnapshot => ({ now, runningCount: 0, finishedCount: 0, running: [], finished: [] })

export function resumeAction(deps: InputDeps): ActionHandler<'session.resume'> {
  return async (action) => {
    const conversation = await deps.store.conversations.get(action.conversationId)
    if (conversation?.kind !== 'session') return refuse('action_stale')
    if (liveSession(deps.directory, conversation.id) !== undefined) return OK
    const { machineId, sessionId, cwd } = conversation
    if (machineId === undefined || sessionId === undefined || cwd === undefined) return refuse('action_stale')
    if (!deps.isOnline(machineId)) return refuse('offline')
    const provider = conversation.provider ?? DEFAULT_PROVIDER
    if (!deps.directory.providers.canLaunch(machineId, provider)) return refuse('provider_unknown', { provider, machine: await deps.machineName(machineId) })
    await deps.directory.resumeOn(sessionId, machineId, cwd)
    const accountId = deps.directory.accountOf(sessionId)
    try {
      await deps.command(machineId, 'resume', {
        cwd,
        provider,
        sessionId,
        ...(accountId === undefined ? {} : { accountId }),
        ...resumeName(conversation),
      })
    } catch (e) {
      return failureOf(e, deps.log('input'))
    }
    return OK
  }
}

export function closeAction(deps: InputDeps): ActionHandler<'session.close'> {
  return async (action) => {
    const s = liveSession(deps.directory, action.conversationId)
    if (s === undefined) return refuse('session_ended')
    if (!action.confirm) {
      const yes = deps.records.button({ ...action, confirm: true }, { code: 'button_close' })
      await say(deps, action.conversationId, [{ type: 'notice', code: s.status === 'idle' ? 'close_confirm' : 'close_confirm_busy' }], [[yes]])
      return OK
    }
    try {
      const reply = await deps.command(s.machineId, 'close', { tag: s.tag, ...(s.pane === undefined ? {} : { pane: s.pane }) })
      if (!reply.closed) return refuse('not_scherff')
    } catch (e) {
      return failureOf(e, deps.log('input'))
    }
    await say(deps, action.conversationId, [{ type: 'notice', code: 'closed_by_user' }])
    return OK
  }
}

export function subagentsAction(deps: InputDeps): ActionHandler<'session.subagents'> {
  return async (action) => {
    const s = liveSession(deps.directory, action.conversationId)
    if (s === undefined) return refuse('session_ended')
    if (!deps.directory.providers.capabilitiesOf(s.machineId, s.provider).subagents) return refuse('not_supported', { provider: s.provider })
    try {
      const snapshot = (await deps.command(s.machineId, 'subagents', { tag: s.tag })) ?? emptySnapshot(deps.clock.now())
      if (action.quiet === true) return { ok: true, subagents: snapshot }
      const stopped = s.status === 'idle'
      await say(deps, action.conversationId, [{ type: 'subagents', snapshot, stopped }])
    } catch (e) {
      return failureOf(e, deps.log('input'))
    }
    return OK
  }
}

export function heldDeleteAction(deps: InputDeps, held: HeldQueue): ActionHandler<'held.delete'> {
  return async (action) => {
    const s = liveSession(deps.directory, action.conversationId)
    const key = s?.key ?? action.conversationId
    const removed = await inSerial(deps, key, async () => ((await held.remove(action.conversationId, action.entryId)) ? OK : refuse('action_stale')))
    return removed
  }
}

export function heldSendNowAction(deps: InputDeps, held: HeldQueue): ActionHandler<'held.sendNow'> {
  return async (action) => {
    const s = liveSession(deps.directory, action.conversationId)
    if (s === undefined) return refuse('session_ended')
    return inSerial(deps, s.key, async () => {
      if ((await held.count(action.conversationId)) === 0) return refuse('action_stale')
      return (await held.deliver(s)) ? OK : refuse('offline')
    })
  }
}
