import type { DashboardState } from '../api/schemas'

export type Machine = DashboardState['machines'][number]
export type Account = Machine['accounts'][string][number]

export function accountsOf(machine: Machine | undefined, provider: string | undefined): Account[] {
  if (machine === undefined || provider === undefined) return []
  const declared = machine.providers.find((entry) => entry.id === provider)
  return declared?.capabilities.accounts === true ? (machine.accounts[provider] ?? []) : []
}

export function pickAccount(list: Account[]): string | undefined {
  const standard = list.find((a) => a.isDefault)
  const usable = standard?.loggedOut === true ? list.find((a) => a.loggedOut !== true) : undefined
  return (list.find((a) => a.last === true) ?? usable ?? standard ?? list[0])?.id
}
