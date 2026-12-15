import { accountsOf, showAccounts } from './accounts'
import type { Machine } from './accounts'
import type { Step, StepButton, Wizards } from './flow'
import { launchableProviders } from './pickers'

const TITLE_LIMIT = 60

function clip(text: string): string {
  const chars = Array.from(text)
  return chars.length <= TITLE_LIMIT ? text : `${chars.slice(0, TITLE_LIMIT - 1).join('')}…`
}

export async function showPast(
  wizards: Wizards,
  machine: Machine,
  path: string,
  provider: string | undefined,
  messageId: number | undefined,
): Promise<string | undefined> {
  let past
  try {
    past = await wizards.deps.ctx.pastSessions(machine.id, path, undefined, provider)
  } catch (error) {
    wizards.deps.ctx.log({ level: 'warn', message: 'telegram past sessions failed', data: { error: error instanceof Error ? error.message : String(error) } })
    return wizards.refusal({ ok: false, code: 'offline' })
  }
  const rows: StepButton[][] = past.map((entry) => [
    {
      text: clip(entry.title),
      step: { kind: 'past', flow: 'res', machineId: machine.id, path, sessionId: entry.sessionId, ...(provider === undefined ? {} : { provider }) },
    },
  ])
  await wizards.show(messageId, wizards.html(past.length === 0 ? 'wizard.no_past' : 'wizard.pick_session'), rows)
  return undefined
}

async function liveConversation(wizards: Wizards, sessionId: string): Promise<string | undefined> {
  const { ctx } = wizards.deps
  const conversation = (await ctx.conversations()).find((entry) => entry.sessionId === sessionId && entry.status === 'open')
  if (conversation === undefined) return undefined
  return (await wizards.state()).sessions.some((session) => session.conversationId === conversation.id) ? conversation.id : undefined
}

export async function resume(wizards: Wizards, machine: Machine, step: Step, messageId: number | undefined): Promise<string | undefined> {
  const { path, sessionId, accountId: picked } = step
  if (path === undefined || sessionId === undefined) return wizards.refusal({ ok: false, code: 'action_stale' })
  const live = await liveConversation(wizards, sessionId)
  if (live !== undefined) {
    await wizards.deps.control.ping(live)
    await wizards.finish()
    return undefined
  }
  const provider = step.provider ?? launchableProviders(machine)[0]?.id
  const accounts = accountsOf(machine, provider, picked)
  if (picked !== undefined && accounts.chosen === undefined) return wizards.refusal({ ok: false, code: 'action_stale' })
  if (accounts.mustPick) {
    await showAccounts(wizards, accounts, messageId, (accountId) => ({ ...step, kind: 'account', accountId }))
    return undefined
  }
  const result = await wizards.run({
    type: 'session.resumePast',
    machineId: machine.id,
    cwd: path,
    sessionId,
    ...(provider === undefined ? {} : { provider }),
    ...(picked === undefined ? {} : { accountId: picked }),
  })
  if (!result.ok) return wizards.toast(result)
  await wizards.finish()
  return undefined
}
