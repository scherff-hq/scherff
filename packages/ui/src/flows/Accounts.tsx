import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { accountsOf, pickAccount, ui } from '@scherff/client'
import type { Account, Machine, Shown } from '@scherff/client'
import { Choice } from './Choice'
import type { Option } from './Choice'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'

function accountOption(account: Account): Option {
  return { value: account.id, label: account.loggedOut === true ? `${account.label} · ${ui('control.logged_out')}` : account.label }
}

export interface Target {
  machine: Machine | undefined
  machineId: string
  providers: Machine['providers']
  providerId: string | undefined
  accounts: Account[]
  accountId: string | undefined
  pickMachine: (id: string) => void
  pickProvider: (id: string) => void
  pickAccount: (id: string) => void
}

export function useTarget(machines: Machine[], first: string | undefined): Target {
  const [machineId, setMachineId] = useState(first ?? '')
  const [provider, setProvider] = useState<string | undefined>(undefined)
  const [account, setAccount] = useState<string | undefined>(undefined)
  const machine = machines.find((entry) => entry.id === machineId)
  const providers = machine?.providers ?? []
  const providerId = provider ?? providers[0]?.id
  const accounts = accountsOf(machine, providerId)
  const accountId = account !== undefined && accounts.some((entry) => entry.id === account) ? account : pickAccount(accounts)
  return {
    machine,
    machineId,
    providers,
    providerId,
    accounts,
    accountId,
    pickMachine(id) {
      setMachineId(id)
      setProvider(undefined)
      setAccount(undefined)
    },
    pickProvider(id) {
      setProvider(id)
      setAccount(undefined)
    },
    pickAccount: setAccount,
  }
}

export function ProviderChoice({ prefix, target }: { prefix: string; target: Target }): React.JSX.Element | null {
  if (target.providers.length < 2) return null
  return (
    <Choice
      id={`${prefix}-provider`}
      label={ui('new.provider')}
      options={target.providers.map((entry) => ({ value: entry.id, label: entry.label }))}
      value={target.providerId ?? ''}
      onChange={target.pickProvider}
    />
  )
}

export function PaidNote({ testID, text }: { testID: string; text: Shown }): React.JSX.Element {
  return (
    <Txt testID={testID} style={styles.note}>
      {text}
    </Txt>
  )
}

export function AccountChoice({
  prefix,
  target,
  keepSingle,
  paidNote = false,
}: {
  prefix: string
  target: Target
  keepSingle: boolean
  paidNote?: boolean
}): React.JSX.Element | null {
  if (target.accounts.length === 0 || (!keepSingle && target.accounts.length < 2)) return null
  const paid = paidNote && target.accounts.find((entry) => entry.id === target.accountId)?.api !== undefined
  return (
    <>
      <Choice
        id={`${prefix}-acct`}
        label={ui('new.account')}
        options={target.accounts.map(accountOption)}
        value={target.accountId ?? ''}
        onChange={target.pickAccount}
        hidden={target.accounts.length < 2}
      />
      {paid ? <PaidNote testID={`${prefix}-paid`} text={ui('models.paid')} /> : null}
    </>
  )
}

const styles = StyleSheet.create({
  note: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
})
