import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Exec } from '../util/exec'

export interface KeychainDeps {
  security: Exec
  realHome: string
  timeoutMs: number
  platform: NodeJS.Platform
}

export const accountHome = (root: string): string => join(root, 'home')

const keychainPath = (root: string): string => join(accountHome(root), 'Library', 'Keychains', 'scherff.keychain-db')

const passwordPath = (root: string): string => join(root, 'keychain.pass')

export class Keychain {
  constructor(private readonly deps: KeychainDeps) {}

  async create(root: string): Promise<void> {
    if (!this.active(root)) return
    const password = randomBytes(32).toString('base64url')
    writeFileSync(passwordPath(root), password, { mode: 0o600 })
    const keychain = keychainPath(root)
    await this.run(root, ['create-keychain', '-p', password, keychain])
    await this.run(root, ['set-keychain-settings', keychain])
    await this.run(root, ['list-keychains', '-d', 'user', '-s', keychain])
    await this.run(root, ['default-keychain', '-d', 'user', '-s', keychain])
  }

  async unlock(root: string): Promise<void> {
    if (!this.active(root)) return
    const password = readFileSync(passwordPath(root), 'utf8')
    await this.run(root, ['unlock-keychain', '-p', password, keychainPath(root)])
  }

  private active(root: string): boolean {
    if (this.deps.platform !== 'darwin') return false
    if (accountHome(root) === this.deps.realHome) throw new Error('refusing to run security with the real home')
    return true
  }

  private async run(root: string, args: string[]): Promise<void> {
    const [subcommand = ''] = args
    const result = await this.deps.security(['security', ...args], {
      env: { ...process.env, HOME: accountHome(root) },
      timeoutMs: this.deps.timeoutMs,
      discardStderr: true,
    })
    if (result.code !== 0) throw new Error(`security ${subcommand} exited ${String(result.code)}`)
  }
}
