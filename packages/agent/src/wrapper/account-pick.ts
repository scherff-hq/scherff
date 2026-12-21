import type { Account } from '../accounts/accounts'
import { t } from '../i18n/t'
import { findAccount, takeAccountFlag } from './account-flag'
import { shouldBridge } from './bridge-args'

export interface PickState {
  lastAccount?: string | undefined
  interactive: boolean
  forced?: string
  launched?: boolean
}

export type AccountPrompt = (accounts: Account[]) => Promise<Account | undefined>

export type PickResult = { kind: 'account'; account: Account; argv: string[]; remember: boolean } | { kind: 'cancelled' } | { kind: 'error'; message: string }

export interface PromptIo {
  write: (text: string) => void
  readLine: () => Promise<string | null>
}

function forcedAccount(forced: string, accounts: Account[], argv: string[]): PickResult {
  const account = accounts.find((a) => a.id === forced)
  if (!account) return { kind: 'error', message: t('wrapper.unknownAccount', { id: forced }) }
  return { kind: 'account', account, argv, remember: false }
}

function flaggedAccount(flag: string, accounts: Account[], argv: string[]): PickResult {
  const account = findAccount(accounts, flag)
  if (!account) return { kind: 'error', message: t('wrapper.noAccountMatch', { value: flag }) }
  return { kind: 'account', account, argv, remember: account.api === undefined }
}

export async function pickLaunchAccount(argv: string[], state: PickState, accounts: Account[], prompt: AccountPrompt): Promise<PickResult> {
  const { argv: rest, flag } = takeAccountFlag(argv, accounts)
  const ask = async (): Promise<PickResult> => {
    const account = await prompt(accounts)
    return account ? { kind: 'account', account, argv: rest, remember: account.api === undefined } : { kind: 'cancelled' }
  }
  if (state.forced !== undefined) return forcedAccount(state.forced, accounts, rest)
  if (typeof flag === 'string') return flaggedAccount(flag, accounts, rest)
  if (flag === true && state.launched !== true) {
    return state.interactive ? ask() : { kind: 'error', message: t('wrapper.accountNeedsTerminal') }
  }
  const last = state.lastAccount === undefined ? undefined : accounts.find((a) => a.id === state.lastAccount && a.api === undefined)
  if (last) return { kind: 'account', account: last, argv: rest, remember: false }
  if (state.interactive && state.launched !== true && accounts.length > 1 && shouldBridge(rest)) return ask()
  const fallback = accounts.find((a) => a.isDefault) ?? accounts.find((a) => a.api === undefined)
  if (!fallback) return { kind: 'cancelled' }
  return { kind: 'account', account: fallback, argv: rest, remember: false }
}

export function accountLabel(account: Account): string {
  const label = account.label ?? account.email ?? (account.isDefault ? '~/.claude' : account.id)
  return account.loggedIn === false ? `${label} (${t('wrapper.accountNotLoggedIn')})` : label
}

export async function promptAccount(accounts: Account[], io: PromptIo): Promise<Account | undefined> {
  const list = accounts.map((a, i) => `  ${String(i + 1)}) ${accountLabel(a)}`).join('\n')
  io.write(`${t('wrapper.accountPrompt')}\n${list}\n`)
  for (;;) {
    io.write(t('wrapper.accountChoice', { count: accounts.length }))
    const line = await io.readLine()
    if (line === null) return undefined
    const text = line.trim()
    const account = /^\d+$/.test(text) ? accounts[Number(text) - 1] : undefined
    if (account) return account
  }
}
