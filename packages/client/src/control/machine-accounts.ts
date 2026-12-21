import type { DashboardState } from '../api/schemas'

export type Machine = DashboardState['machines'][number]
export type Account = Machine['accounts'][string][number]

export function accountsOf(machine: Machine | undefined, provider: string | undefined): Account[] {
  if (machine === undefined || provider === undefined) return []
  const declared = machine.providers.find((entry) => entry.id === provider)
  return declared?.capabilities.accounts === true ? (machine.accounts[provider] ?? []) : []
}

export function pickAccount(list: Account[]): string | undefined {
  const own = list.filter((a) => a.api === undefined)
  const standard = own.find((a) => a.isDefault)
  const usable = standard?.loggedOut === true ? own.find((a) => a.loggedOut !== true) : undefined
  return (own.find((a) => a.last === true) ?? usable ?? standard ?? own[0])?.id
}
