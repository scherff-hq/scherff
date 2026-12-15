import type { Action } from '@scherff/sdk'
import { accountFields, accountsOf, showAccounts } from './accounts'
import type { Machine } from './accounts'
import type { NamePrompt, Wizards } from './flow'

function startAction(prompt: NamePrompt, name: string | undefined): Action {
  return {
    type: 'session.start',
    machineId: prompt.machineId,
    cwd: prompt.path,
    ...(prompt.provider === undefined ? {} : { provider: prompt.provider }),
    ...(prompt.accountId === undefined ? {} : { accountId: prompt.accountId }),
    ...(name === undefined ? {} : { name }),
  }
}

function nameOf(text: string): string | undefined {
  const name = text.trim()
  return name === '' || name === '-' ? undefined : name
}

async function launch(wizards: Wizards, prompt: NamePrompt, name: string | undefined): Promise<void> {
  const result = await wizards.run(startAction(prompt, name))
  if (!result.ok) await wizards.say(wizards.refusal(result))
  await wizards.finish()
}

export async function askAccount(
  wizards: Wizards,
  machine: Machine,
  path: string,
  provider: string | undefined,
  messageId: number | undefined,
): Promise<string | undefined> {
  await showAccounts(wizards, accountsOf(machine, provider), messageId, (accountId) => ({
    kind: 'account',
    flow: 'new',
    machineId: machine.id,
    path,
    ...(provider === undefined ? {} : { provider }),
    accountId,
  }))
  return undefined
}

export async function askName(
  wizards: Wizards,
  machine: Machine,
  path: string,
  provider: string | undefined,
  messageId: number | undefined,
  picked?: string,
): Promise<string | undefined> {
  const accounts = accountsOf(machine, provider, picked)
  if (picked !== undefined && accounts.chosen === undefined) return wizards.refusal({ ok: false, code: 'action_stale' })
  if (accounts.mustPick) return askAccount(wizards, machine, path, provider, messageId)
  const shown = accounts.several ? accounts.chosen : undefined
  const html =
    shown === undefined
      ? wizards.html('wizard.name_prompt')
      : `${wizards.html('wizard.name_prompt')}\n${wizards.html('wizard.account_line', { label: shown.label })}`
  const rows = accounts.several
    ? [
        [
          {
            text: wizards.plain('wizard.change_account'),
            step: { kind: 'change' as const, flow: 'new' as const, machineId: machine.id, path, ...(provider === undefined ? {} : { provider }) },
          },
        ],
      ]
    : []
  await wizards.show(messageId, html, rows)
  wizards.expect({ kind: 'name', machineId: machine.id, path, ...(provider === undefined ? {} : { provider }), ...accountFields(picked) })
  return undefined
}

export function nameTyped(wizards: Wizards, prompt: NamePrompt, text: string): Promise<void> {
  return launch(wizards, prompt, nameOf(text))
}

export function nameExpired(wizards: Wizards, prompt: NamePrompt): Promise<void> {
  return launch(wizards, prompt, undefined)
}
