import type { DashboardState } from '@scherff/sdk'
import type { StepButton, Step, Wizards } from './flow'

export type Machine = DashboardState['machines'][number]
type Account = Machine['accounts'][string][number]

export interface Accounts {
  provider: string | undefined
  list: Account[]
  chosen: Account | undefined
  several: boolean
  mustPick: boolean
}

export function accountsOf(machine: Machine, provider: string | undefined, picked?: string): Accounts {
  const accountless = machine.providers.find((entry) => entry.id === provider)?.capabilities.accounts !== true
  const list = provider === undefined || accountless ? [] : (machine.accounts[provider] ?? [])
  const several = list.length > 1
  const remembered = several
    ? list.find((account) => account.last === true && account.loggedOut !== true && account.api === undefined)
    : list.find((account) => account.api === undefined)
  const chosen = picked === undefined ? remembered : list.find((account) => account.id === picked)
  return { provider, list, chosen, several, mustPick: several && chosen === undefined && picked === undefined }
}

export function accountFields(picked: string | undefined): { accountId?: string } {
  return picked === undefined ? {} : { accountId: picked }
}

export function showAccounts(wizards: Wizards, accounts: Accounts, messageId: number | undefined, stepFor: (accountId: string) => Step): Promise<number> {
  const rows: StepButton[][] = accounts.list.map((account) => [
    { text: wizards.plain('wizard.open_with', { label: account.label }), step: stepFor(account.id) },
  ])
  return wizards.show(messageId, wizards.html('wizard.pick_account'), rows)
}
