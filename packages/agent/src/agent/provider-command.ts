import type { ProviderCommand } from '../plugin'
import { accountEnv, claudeBin, type Account } from '../accounts/accounts'

type Env = Record<string, string | undefined>

export interface ProviderCommandOptions {
  home: string
  accounts(): Account[]
  env(): Env
  userHome?: string
}

const SESSION_VARIABLES = ['SCHERFF_TAG', 'SCHERFF_ACCOUNT']

export function providerCommandOf(options: ProviderCommandOptions): (provider: string, accountId?: string) => ProviderCommand | undefined {
  return (provider, accountId) => {
    if (provider !== 'claude') return undefined
    const account = accountId === undefined ? options.accounts().find((a) => a.isDefault) : options.accounts().find((a) => a.id === accountId)
    if (!account) return undefined
    const overrides = accountEnv(account)
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries({ ...options.env(), ...overrides })) {
      if (value !== undefined && !SESSION_VARIABLES.includes(key)) env[key] = value
    }
    return { cmd: [claudeBin(options.home, options.userHome)], env }
  }
}
