import { createDismissable } from './dismiss'
import type { ActionButton, IntentResult } from '@scherff/sdk'
import { failureOf, liveSession, OK, refuse } from '../input/common'
import type { ActionHandler } from '../input/common'
import { continueTargets } from '../flow/context'
import type { ContinueTarget } from '../flow/context'
import { noticeBlock } from './chat'
import { isRefusal, target } from './common'
import type { ControlDeps } from './common'
import type { HubSession } from '../sessions/directory'

type Continue = Extract<Parameters<ActionHandler<'session.continueWith'>>[0], { type: 'session.continueWith' }>

async function begin(deps: ControlDeps, live: HubSession, machineId: string, chosen: ContinueTarget, keep: boolean): Promise<IntentResult | undefined> {
  try {
    await deps.links.command(machineId, 'rolloverStart', {
      tag: live.tag,
      provider: chosen.provider,
      ...(chosen.accountId === undefined ? {} : { accountId: chosen.accountId }),
      keep,
    })
  } catch (e) {
    return failureOf(e, deps.log('control'))
  }
  return undefined
}

export function continueWithAction(deps: ControlDeps): ActionHandler<'session.continueWith'> {
  const ask = async (conversationId: string, code: 'continue_pick' | 'continue_mode', rows: ActionButton[][]): Promise<IntentResult> => {
    await createDismissable(deps.records, conversationId, [noticeBlock(code)], rows)
    return OK
  }

  const pick = (action: Continue, targets: ContinueTarget[]): Promise<IntentResult> =>
    ask(
      action.conversationId,
      'continue_pick',
      targets.map((t) => [
        deps.records.button(
          {
            type: 'session.continueWith',
            conversationId: action.conversationId,
            provider: t.provider,
            ...(t.accountId === undefined ? {} : { accountId: t.accountId }),
          },
          { text: t.label },
        ),
      ]),
    )

  const chooseMode = (action: Continue): Promise<IntentResult> =>
    ask(action.conversationId, 'continue_mode', [
      [
        deps.records.button({ ...action, mode: 'replace' }, { code: 'button_continue_replace' }),
        deps.records.button({ ...action, mode: 'beside' }, { code: 'button_continue_beside' }),
      ],
    ])

  return async (action) => {
    const conversation = await deps.store.conversations.get(action.conversationId)
    const live = conversation?.kind === 'session' ? liveSession(deps.directory, conversation.id) : undefined
    if (live === undefined) return refuse('action_stale')
    if (!deps.links.capabilitiesOf(live.machineId, live.provider).rollover) return refuse('not_supported', { provider: live.provider })
    const machine = await target(deps, live.machineId)
    if (isRefusal(machine)) return machine
    const targets = continueTargets({ accounts: (m, p) => deps.links.accounts(m, p), directory: deps.directory }, live)
    if (action.provider === undefined) return targets.length === 0 ? refuse('action_stale') : pick(action, targets)
    const chosen = targets.find((t) => t.provider === action.provider && t.accountId === action.accountId)
    if (chosen === undefined) return refuse('action_stale')
    if (action.mode === undefined) return chooseMode(action)
    if (live.status !== 'idle') return refuse('session_busy')
    const failed = await begin(deps, live, machine.id, chosen, action.mode === 'beside')
    if (failed !== undefined) return failed
    await deps.records.createMessage({
      conversationId: action.conversationId,
      author: { kind: 'system' },
      blocks: [noticeBlock('continue_started', { provider: deps.links.providerLabel(machine.id, chosen.provider) })],
      notify: false,
    })
    return OK
  }
}
