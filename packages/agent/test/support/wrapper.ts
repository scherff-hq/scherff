import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '../../src/index'
import { shortDir } from './sessions'

export const defaultAccount: Account = { id: 'default', isDefault: true }
export const workAccount: Account = { id: 'w1', email: 'Work@Corp.com', dir: '/s/accounts/w1', isDefault: false }
export const homeAccount: Account = { id: 'h2', email: 'me@home.net', dir: '/s/accounts/h2', isDefault: false }
export const allAccounts = [defaultAccount, workAccount, homeAccount]

export const neverPrompt = (): Promise<never> => Promise.reject(new Error('prompt must not be called'))

export const WRAPPER_BIN = join(import.meta.dir, '..', '..', 'bin', 'claude-scherff.ts')

export interface WrapperRoot {
  home: string
  userHome: string
  claude: string
}

export function wrapperRoot(accounts: { id: string; email?: string }[] = [], config: Record<string, unknown> | string = {}): WrapperRoot {
  const home = shortDir()
  const userHome = join(home, 'user')
  mkdirSync(userHome)
  const claude = join(home, 'claude')
  const script = `#!/bin/sh
printf '%s\\n' "$@" > "\${ARGV_OUT:-/dev/null}"
echo "CFG=\${CLAUDE_CONFIG_DIR-unset} TAG=\${SCHERFF_TAG-unset} FOO=\${FOO-unset} LEAK=\${LEAK-unset} ARGS=$*"
`
  writeFileSync(claude, script, { mode: 0o755 })
  writeFileSync(join(home, 'claude-path'), `${claude}\n`)
  const body =
    typeof config === 'string' ? config : JSON.stringify({ hubUrl: 'ws://127.0.0.1:1', machineId: 'laptop', token: 't', name: 'Laptop', accounts, ...config })
  writeFileSync(join(home, 'agent.json'), body, { mode: 0o600 })
  chmodSync(join(home, 'agent.json'), 0o600)
  return { home, userHome, claude }
}

export interface WrapperResult {
  code: number
  out: string
  err: string
}

export function runWrapper(root: WrapperRoot, args: string[], extra: Record<string, string> = {}, bin: string = WRAPPER_BIN): WrapperResult {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: root.userHome,
    SCHERFF_DIR: root.home,
    CLAUDE_CONFIG_DIR: '/inherited',
    ...extra,
  }
  const run = Bun.spawnSync([process.execPath, '--no-env-file', bin, ...args], { env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() }
}
