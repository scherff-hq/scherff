import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { listAccounts } from '../../accounts/accounts'
import { accountDir } from '../../accounts/accounts'
import { accountHome } from '../../accounts/keychain'
import { DEFAULT_ACCOUNT_ID } from '../../accounts/default-account'
import { loadAgentConfig } from '../../config/agent-config'
import type { ToolkitContext, ToolkitWriter } from '../types'
import { antigravityWriter } from './antigravity'
import { ClaudeWriter } from './claude'
import { CodexWriter } from './codex'
import { geminiCliWriter } from './gemini-cli'

function geminiHomes(ctx: ToolkitContext): { accountId: string; home: string }[] {
  const configured = existsSync(join(ctx.scherffHome, 'agent.json'))
    ? loadAgentConfig(ctx.scherffHome)
        .accounts.filter((entry) => entry.provider === 'gemini' && entry.id !== DEFAULT_ACCOUNT_ID)
        .map((entry) => ({ accountId: entry.id, home: accountHome(accountDir(entry.id, ctx.scherffHome)) }))
    : []
  return [{ accountId: DEFAULT_ACCOUNT_ID, home: ctx.home }, ...configured]
}

function claudeWriters(ctx: ToolkitContext): ClaudeWriter[] {
  const accounts = existsSync(join(ctx.scherffHome, 'agent.json'))
    ? listAccounts({ home: ctx.home, scherffHome: ctx.scherffHome })
    : [{ id: DEFAULT_ACCOUNT_ID, isDefault: true }]
  return accounts.map((account) => {
    if (account.dir === undefined) return new ClaudeWriter(ctx, account, join(ctx.home, '.claude.json'), join(ctx.home, '.claude'))
    return new ClaudeWriter(ctx, account, join(account.dir, '.claude.json'), account.dir)
  })
}

export function buildWriters(ctx: ToolkitContext): ToolkitWriter[] {
  const homes = geminiHomes(ctx)
  return [
    ...claudeWriters(ctx),
    ...homes.map((entry) => antigravityWriter(ctx, entry.accountId, entry.home)),
    ...homes.map((entry) => geminiCliWriter(ctx, entry.accountId, entry.home)),
    new CodexWriter(ctx, join(ctx.home, '.codex')),
  ]
}
