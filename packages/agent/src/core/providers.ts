import { CONNECTION_KINDS, type Hello, type ProviderInfo } from '@scherff/protocol'
import type { AgentCoreDeps } from './deps'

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

export const connectionsHello = (): Pick<Hello, 'connections' | 'hubConnections' | 'connectionKinds'> => ({
  connections: true,
  hubConnections: true,
  connectionKinds: [...CONNECTION_KINDS],
})

export function offeredFields({ providerInstaller, ownAgents }: AgentCoreDeps): Pick<Hello, 'installable' | 'ownAgents'> {
  return {
    ...(providerInstaller === undefined ? {} : { installable: providerInstaller.installable() }),
    ...(ownAgents === undefined ? {} : { ownAgents: ownAgents.list() }),
  }
}
