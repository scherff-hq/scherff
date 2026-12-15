import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AccountEntry } from '../../src/index'
import { tempDir } from './sessions'

export interface Roots {
  root: string
  scherffHome: string
  home: string
}

export function writeAgentConfig(scherffHome: string, accounts: AccountEntry[] = [], extra: Record<string, unknown> = {}): string {
  mkdirSync(scherffHome, { recursive: true })
  const file = join(scherffHome, 'agent.json')
  const config = { hubUrl: 'wss://hub.example/agent', machineId: 'mac', token: 't', name: 'Laptop', accounts, ...extra }
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 })
  chmodSync(file, 0o600)
  return file
}

export function accountRoots(accounts: AccountEntry[] = []): Roots {
  const root = tempDir('sh-acc-')
  const scherffHome = join(root, 'scherff')
  const home = join(root, 'home')
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), '{}')
  writeAgentConfig(scherffHome, accounts)
  for (const a of accounts) mkdirSync(join(scherffHome, 'accounts', a.id), { recursive: true })
  return { root, scherffHome, home }
}
