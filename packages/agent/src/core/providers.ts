import type { ProviderInfo } from '@scherff/protocol'

export const CLAUDE_PROVIDER: ProviderInfo = {
  id: 'claude',
  label: 'Claude',
  capabilities: {
    accounts: true,
    usage: true,
    context: true,
    handoff: true,
    rollover: true,
    compact: true,
    terminal: true,
    resume: true,
    pastSessions: true,
    subagents: true,
    login: false,
  },
}
