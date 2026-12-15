import type { Account } from '../accounts/accounts'

export interface AccountFlag {
  argv: string[]
  flag?: string | true
}

function isSelector(accounts: Account[], token: string): boolean {
  const trimmed = token.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed) >= 1 && Number(trimmed) <= accounts.length
  const lower = trimmed.toLowerCase()
  return accounts.some((a) => a.email?.toLowerCase() === lower)
}

export function takeAccountFlag(argv: string[], accounts: Account[] = []): AccountFlag {
  const rest: string[] = []
  let flag: string | true | undefined
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    if (a === '--') {
      rest.push(...argv.slice(i))
      break
    }
    if (a === '--account') {
      const next = argv[i + 1]
      if (next !== undefined && isSelector(accounts, next)) {
        flag = next
        i++
      } else flag = true
    } else if (a.startsWith('--account=')) flag = a.slice('--account='.length) || true
    else rest.push(a)
  }
  return flag === undefined ? { argv: rest } : { argv: rest, flag }
}

export function findAccount(accounts: Account[], key: string): Account | undefined {
  const trimmed = key.trim()
  if (/^\d+$/.test(trimmed)) return accounts[Number(trimmed) - 1]
  const lower = trimmed.toLowerCase()
  return accounts.find((a) => a.id === trimmed || a.email?.toLowerCase() === lower)
}
