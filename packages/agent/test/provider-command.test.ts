import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { providerCommandOf } from '../src/agent/provider-command'
import type { Account } from '../src/accounts/accounts'
import { shortDir } from './support/sessions'

const accounts: Account[] = [
  { id: 'default', isDefault: true },
  { id: 'work', isDefault: false, dir: '/tmp/sh-accounts/work' },
]

function setup(env: Record<string, string | undefined>, withBin = true) {
  const home = shortDir()
  if (withBin) writeFileSync(join(home, 'claude-path'), process.execPath)
  return { home, command: providerCommandOf({ home, accounts: () => accounts, env: () => env, userHome: shortDir() }) }
}

describe('providerCommand', () => {
  test('returns the claude binary the agent runs and the environment without session variables', () => {
    const { home, command } = setup({ PATH: '/bin', SCHERFF_TAG: 't1', SCHERFF_ACCOUNT: 'work', SCHERFF_DIR: '/tmp/h', KEEP: 'yes' })
    const result = command('claude')
    expect(result?.cmd).toEqual([readBin(home)])
    expect(result?.env).toEqual({ PATH: '/bin', SCHERFF_DIR: '/tmp/h', KEEP: 'yes' })
  })

  test('the default account drops an inherited CLAUDE_CONFIG_DIR', () => {
    const { command } = setup({ CLAUDE_CONFIG_DIR: '/tmp/other', A: '1' })
    expect(command('claude')?.env).toEqual({ A: '1' })
    expect(command('claude', 'default')?.env).toEqual({ A: '1' })
  })

  test('a named account sets CLAUDE_CONFIG_DIR to its folder', () => {
    const { command } = setup({ CLAUDE_CONFIG_DIR: '/tmp/other', A: '1' })
    expect(command('claude', 'work')?.env).toEqual({ A: '1', CLAUDE_CONFIG_DIR: '/tmp/sh-accounts/work' })
  })

  test('an unknown account or an unknown provider gives undefined', () => {
    const { command } = setup({ A: '1' })
    expect(command('claude', 'ghost')).toBeUndefined()
    expect(command('gemini')).toBeUndefined()
  })

  test('undefined environment values are left out', () => {
    const { command } = setup({ A: '1', B: undefined })
    expect(command('claude')?.env).toEqual({ A: '1' })
  })

  test('without a recorded binary the command is plain claude', () => {
    const { command } = setup({}, false)
    expect(command('claude')?.cmd).toEqual(['claude'])
  })
})

function readBin(home: string): string {
  return readFileSync(join(home, 'claude-path'), 'utf8').trim()
}
