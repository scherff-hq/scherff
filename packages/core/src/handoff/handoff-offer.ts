import { endsTurn, wipNeeded } from '@scherff/protocol'
import type { HandoffState, ProviderAccount } from '@scherff/protocol'
import type { ActionButton, Block, HandoffMode, IntentResult, LabelRef, Ulid } from '@scherff/sdk'
import { noticeBlock } from '../control/chat'
import { accountLabel } from '../control/common'
import { OK, refuse } from '../input/common'
import { DEFAULT_PROVIDER } from '../providers'
import { failureBlocks, flush, machineName, prepare, readCopy, stepError } from './handoff-steps'
import type { HandoffDeps, HandoffRun } from './handoff-steps'

export type Press = (mode: HandoffMode, label: LabelRef, accountId?: string) => ActionButton

export function pressFor(deps: HandoffDeps, run: HandoffRun): Press {
  return (mode, label, accountId) =>
    deps.records.button(
      { type: 'session.handoff', conversationId: run.conversationId, target: run.target.id, mode, ...(accountId === undefined ? {} : { accountId }) },
      label,
    )
}

async function say(deps: HandoffDeps, run: HandoffRun, blocks: Block[], actions: ActionButton[][] = []): Promise<void> {
  await deps.records.createMessage({ conversationId: run.conversationId, author: { kind: 'system' }, blocks, actions, notify: false })
}

export async function pickAccount(deps: HandoffDeps, run: HandoffRun, mode: HandoffMode, accounts: ProviderAccount[]): Promise<IntentResult> {
  const press = pressFor(deps, run)
  await say(
    deps,
    run,
    [noticeBlock('switch_pick')],
    accounts.map((a) => [press(mode, { text: accountLabel(a) }, a.id)]),
  )
  return OK
}

async function offlineOffer(deps: HandoffDeps, run: HandoffRun): Promise<IntentResult> {
  const copy = await readCopy(deps, run.machineId, run.sessionId)
  if (copy === undefined) return refuse('handoff_noCopy')
  const blocks = [noticeBlock('handoff_offline'), ...(endsTurn(copy) ? [] : [noticeBlock('handoff_midTurn')])]
  await say(deps, run, blocks, [[pressFor(deps, run)('offline', { code: 'handoff_offlineYes' })]])
  return OK
}

function warnings(state: Extract<HandoffState, { repo: true }>): Block[] {
  const blocks: Block[] = []
  if (state.changes > 0) blocks.push(noticeBlock('handoff_dirty', { count: state.changes }))
  if (!state.pushed) blocks.push(noticeBlock('handoff_unpushed', { branch: state.branch ?? 'HEAD' }))
  if (state.untrackedCount > 0) {
    blocks.push(noticeBlock('handoff_untracked'), { type: 'code', text: state.untracked.map((f) => `• ${f}`).join('\n') })
    const extra = state.untrackedCount - state.untracked.length
    if (extra > 0) blocks.push(noticeBlock('handoff_more', { count: extra }))
  }
  blocks.push(noticeBlock('handoff_plainNote'))
  return blocks
}

async function stateOffer(deps: HandoffDeps, run: HandoffRun, state: HandoffState): Promise<IntentResult> {
  const press = pressFor(deps, run)
  if (!state.repo || (state.clean && state.pushed)) {
    const name = await machineName(deps, run.target.id)
    await say(deps, run, [noticeBlock('handoff_confirm', { name })], [[press('confirm', { code: 'handoff_confirmYes' })]])
    return OK
  }
  const rows: ActionButton[][] = []
  if (wipNeeded(state, false)) rows.push([press('wip', { code: 'handoff_wip' })])
  if (state.untrackedCount > 0) rows.push([press('wipUntracked', { code: 'handoff_wipUntracked' })])
  rows.push([press('plain', { code: 'handoff_plain' })])
  await say(deps, run, warnings(state), rows)
  return OK
}

export async function offer(deps: HandoffDeps, run: HandoffRun): Promise<IntentResult> {
  if (!deps.links.isOnline(run.machineId)) return offlineOffer(deps, run)
  let state: HandoffState
  try {
    await flush(deps, run.machineId, run.sessionId)
    state = await prepare(deps, run.machineId, run.sessionId)
  } catch (e) {
    await say(deps, run, failureBlocks(stepError(deps, 'prepare', e), 'handoff_untouched'))
    return OK
  }
  return stateOffer(deps, run, state)
}

export async function closedOffer(deps: HandoffDeps, conversationId: Ulid): Promise<ActionButton[][] | undefined> {
  const conversation = await deps.store.conversations.get(conversationId)
  if (conversation?.kind !== 'session') return undefined
  const { machineId, cwd } = conversation
  if (machineId === undefined || cwd === undefined || deps.links.isOnline(machineId)) return undefined
  if (!deps.links.capabilitiesOf(machineId, conversation.provider ?? DEFAULT_PROVIDER).handoff) return undefined
  const label = (await deps.favorites.of(machineId)).find((f) => f.path === cwd)?.label
  const rows: ActionButton[][] = []
  if (label === undefined) return rows
  for (const machine of await deps.machines()) {
    if (machine.id === machineId || !deps.links.isOnline(machine.id)) continue
    if (!(await deps.favorites.of(machine.id)).some((f) => f.label === label)) continue
    rows.push([
      deps.records.button({ type: 'session.handoff', conversationId, target: machine.id }, { code: 'handoff_button', params: { name: machine.name } }),
    ])
  }
  return rows
}
