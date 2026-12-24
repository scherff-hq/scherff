import { randomUUID } from 'node:crypto'
import pkg from '../../package.json'
import { spawnChild } from '../acp/spawn'
import type { AgentCore } from '../core/agent-core'
import { ProviderInstaller } from '../providers/install'
import { OwnAgents } from '../providers/own-agents'
import { ProviderRegistry } from '../providers/registry'
import type { CreateAgentOptions } from './options'
import type { AgentParts } from './parts'

type ProviderParts = Pick<AgentParts, 'home' | 'userHome' | 'exec' | 'lifecycle' | 'table' | 'clock' | 'failure'>

type Registered = ProviderParts & { registry: ProviderRegistry }

function buildInstaller(options: CreateAgentOptions, parts: Registered, core: () => AgentCore): ProviderInstaller {
  return new ProviderInstaller({
    registry: parts.registry,
    home: parts.home,
    userHome: parts.userHome,
    machine: options.config.name,
    exec: parts.exec,
    fetch: options.runtime?.fetch ?? fetch,
    newId: randomUUID,
    announce: () => {
      if (!parts.lifecycle.stopped) core().onProvidersChanged()
    },
  })
}

function buildOwnAgents(options: CreateAgentOptions, parts: Registered, core: () => AgentCore): OwnAgents {
  const { config, runtime } = options
  const fail = parts.failure('own-agents')
  return new OwnAgents({
    registry: parts.registry,
    home: parts.home,
    lookup: { userHome: parts.userHome, sessionPath: config.sessionPath, envPath: runtime?.processPath },
    open: {
      machine: config.name,
      version: pkg.version,
      spawn: runtime?.spawn ?? spawnChild,
      killMs: config.acp.killMs,
      drainMs: config.acp.drainMs,
      maxLineLength: config.acp.maxLineLength,
      deadlineMs: config.acp.openDeadlineMs,
      clock: parts.clock,
    },
    inUse: (id) => parts.table.list().some((s) => s.provider === id && s.connected),
    newId: randomUUID,
    announce: () => {
      if (!parts.lifecycle.stopped) core().onProvidersChanged()
    },
    onError: fail,
  })
}

export function buildProviders(
  options: CreateAgentOptions,
  parts: ProviderParts,
  core: () => AgentCore,
): Pick<AgentParts, 'providers' | 'installer' | 'ownAgents'> {
  const { config, runtime } = options
  const { home, userHome } = parts
  const registry = new ProviderRegistry({
    configured: config.providers,
    userHome,
    sessionPath: config.sessionPath,
    home,
    envPath: runtime?.processPath,
  })
  const registered = { ...parts, registry }
  return { providers: registry, installer: buildInstaller(options, registered, core), ownAgents: buildOwnAgents(options, registered, core) }
}
