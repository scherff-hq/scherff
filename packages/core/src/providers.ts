import type { ProviderInfo } from '@scherff/protocol'
import type { ProviderCapabilities } from '@scherff/sdk'

export const DEFAULT_PROVIDER = 'claude'

export const DEFAULT_PROVIDER_LABEL = 'Claude'

const FULL: ProviderCapabilities = {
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
}

const NONE: ProviderCapabilities = {
  accounts: false,
  usage: false,
  context: false,
  handoff: false,
  rollover: false,
  compact: false,
  terminal: false,
  resume: false,
  pastSessions: false,
  subagents: false,
  login: false,
}

const CLAUDE_ONLY: readonly (keyof ProviderCapabilities)[] = ['handoff', 'compact', 'terminal', 'subagents']

export const sendsPermissionOptions = (provider: string): boolean => provider !== DEFAULT_PROVIDER

export interface ProviderLookup {
  providersOf(machineId: string): ProviderInfo[]
  capabilitiesOf(machineId: string, provider: string): ProviderCapabilities
  canLaunch(machineId: string, provider: string): boolean
  providerLabel(machineId: string, provider: string): string
}

function clamp(capabilities: ProviderCapabilities): ProviderCapabilities {
  const clamped = { ...capabilities }
  for (const flag of CLAUDE_ONLY) clamped[flag] = false
  return clamped
}

function accepted(declared: ProviderInfo[]): ProviderInfo[] {
  const seen = new Set<string>()
  const list: ProviderInfo[] = []
  for (const info of declared) {
    if (seen.has(info.id)) continue
    seen.add(info.id)
    list.push(
      info.id === DEFAULT_PROVIDER
        ? { id: info.id, label: DEFAULT_PROVIDER_LABEL, capabilities: { ...FULL } }
        : { id: info.id, label: info.label, capabilities: clamp(info.capabilities) },
    )
  }
  return list
}

export function createProviderLookup(
  declared: (machineId: string) => ProviderInfo[],
  remembered?: (machineId: string, provider: string) => string | undefined,
): ProviderLookup {
  const find = (machineId: string, provider: string): ProviderInfo | undefined => accepted(declared(machineId)).find((info) => info.id === provider)
  return {
    providersOf: (machineId) => accepted(declared(machineId)),
    capabilitiesOf: (machineId, provider) => (provider === DEFAULT_PROVIDER ? { ...FULL } : { ...(find(machineId, provider)?.capabilities ?? NONE) }),
    canLaunch: (machineId, provider) => find(machineId, provider) !== undefined,
    providerLabel: (machineId, provider) =>
      provider === DEFAULT_PROVIDER ? DEFAULT_PROVIDER_LABEL : (find(machineId, provider)?.label ?? remembered?.(machineId, provider) ?? provider),
  }
}
