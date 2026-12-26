import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { accountsOf, pickAccount, ui } from '@scherff/client'
import type { Account, Machine, Shown } from '@scherff/client'
import { Choice, Segments } from './Choice'
import type { Option } from './Choice'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'

const API = 'api:'
const HIGH = 80

function accountNote(account: Account): Pick<Option, 'note' | 'warn'> {
  if (account.loggedOut === true) return { note: ui('control.logged_out') }
  const windows = [account.usage?.fiveHour, account.usage?.sevenDay].flatMap((window) => (window === undefined ? [] : [window.utilization]))
  if (windows.length === 0) return {}
  const n = Math.max(0, Math.min(100, Math.round(Math.max(...windows))))
  return { note: ui('control.percent', { n }), warn: n >= HIGH }
}

function accountOption(account: Account): Option {
  return { value: account.id, label: account.label, ...accountNote(account) }
}

interface Source {
  id: string
  label: string
  accounts: Account[]
}

function sourcesOf(machine: Machine | undefined): Source[] {
  const all = (machine?.providers ?? []).map((entry) => ({ id: entry.id, label: entry.label, accounts: accountsOf(machine, entry.id) }))
  const connected = all.flatMap((entry) => entry.accounts.filter((account) => account.api !== undefined))
  const own = all
    .map((entry) => ({ ...entry, accounts: entry.accounts.filter((account) => account.api === undefined), had: entry.accounts.length }))
    .filter((entry) => entry.had === 0 || entry.accounts.length > 0)
  return [...own, ...(connected.length === 0 ? [] : [{ id: API, label: ui('new.api'), accounts: connected }])]
}

function pickConnection(accounts: Account[]): string | undefined {
  const usable = accounts.filter((account) => (account.api?.models.length ?? 0) > 0)
  return (usable.find((account) => account.last === true) ?? usable[0] ?? accounts[0])?.id
}

export interface Target {
  machine: Machine | undefined
  machineId: string
  sources: Source[]
  sourceId: string | undefined
  connected: boolean
  providerId: string | undefined
  accounts: Account[]
  accountId: string | undefined
  pickMachine: (id: string) => void
  pickSource: (id: string) => void
  pickAccount: (id: string) => void
}

export function useTarget(machines: Machine[], first: string | undefined): Target {
  const [machineId, setMachineId] = useState(first ?? '')
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const [account, setAccount] = useState<string | undefined>(undefined)
  const machine = machines.find((entry) => entry.id === machineId)
  const sources = sourcesOf(machine)
  const source = sources.find((entry) => entry.id === picked) ?? sources[0]
  const accounts = source?.accounts ?? []
  const connected = source?.id === API
  const usual = connected ? pickConnection(accounts) : pickAccount(accounts)
  const accountId = accounts.some((entry) => entry.id === account) ? account : usual
  const holder = machine?.providers.find((entry) => accountsOf(machine, entry.id).some((item) => item.id === accountId))
  return {
    machine,
    machineId,
    sources,
    sourceId: source?.id,
    connected,
    providerId: connected ? holder?.id : source?.id,
    accounts,
    accountId,
    pickMachine(id) {
      setMachineId(id)
      setPicked(undefined)
      setAccount(undefined)
    },
    pickSource(id) {
      setPicked(id)
      setAccount(undefined)
    },
    pickAccount: setAccount,
  }
}

export function ProviderChoice({ prefix, target }: { prefix: string; target: Target }): React.JSX.Element | null {
  if (target.sources.length < 2) return null
  return (
    <Segments
      id={`${prefix}-provider`}
      label={ui('new.provider')}
      options={target.sources.map((entry) => ({ value: entry.id, label: entry.label }))}
      value={target.sourceId ?? ''}
      onChange={target.pickSource}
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

export function AccountChoice({ prefix, target, keepSingle }: { prefix: string; target: Target; keepSingle: boolean }): React.JSX.Element | null {
  if (target.accounts.length === 0 || (!keepSingle && target.accounts.length < 2)) return null
  return (
    <Choice
      id={`${prefix}-acct`}
      label={ui(target.connected ? 'server.connection' : 'new.account')}
      options={target.accounts.map(accountOption)}
      value={target.accountId ?? ''}
      onChange={target.pickAccount}
    />
  )
}

const styles = StyleSheet.create({
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, paddingBottom: 6 },
})
