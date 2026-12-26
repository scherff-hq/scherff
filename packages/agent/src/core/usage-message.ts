import type { AgentToHub } from '@scherff/protocol'
import type { UsageEntry } from './deps'

type UsageMessage = Extract<AgentToHub, { type: 'usage' }>

export function usageMessage(all: UsageEntry[]): UsageMessage {
  const entries: UsageMessage['entries'] = []
  const providerEntries: NonNullable<UsageMessage['providerEntries']> = []
  for (const { provider, ...rest } of all) {
    if (provider === undefined) entries.push(rest)
    else providerEntries.push({ provider, ...rest })
  }
  return providerEntries.length === 0 ? { type: 'usage', entries } : { type: 'usage', entries, providerEntries }
}
