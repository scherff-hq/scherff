import type { SessionInfo } from '@scherff/protocol'
import { createProviderLookup, createSessionDirectory } from '../../src/index'
import type { Machine, ProviderLookup, SessionDirectory, Store } from '../../src/index'
import { rig } from './helpers'
import { CLAUDE_PROVIDER } from './ws'
import type { Rig } from './helpers'
import type { StoreEnv } from './stores'

export const SID_A = '0f8fad5b-d9cb-469f-a165-70867728950e'
export const SID_B = '1f8fad5b-d9cb-469f-a165-70867728950e'
export const SID_C = '2f8fad5b-d9cb-469f-a165-70867728950e'

export function snap(tag: string, over: Partial<SessionInfo> = {}): SessionInfo {
  return { tag, provider: 'claude', cwd: '/w/demo', status: 'idle', connected: true, lastSeen: 1, ...over }
}

export interface SessionRig extends Rig {
  directory: SessionDirectory
  machines: Machine[]
  favorites: Map<string, { label: string; path: string }[]>
  reopen(): Promise<SessionDirectory>
  useProviders(lookup: ProviderLookup): void
}

export async function sessionRig(env: StoreEnv, machines: Machine[] = [{ id: 'mac', name: 'MacBook' }]): Promise<SessionRig> {
  const base = await rig(env)
  const favorites = new Map<string, { label: string; path: string }[]>()
  let source: ProviderLookup = createProviderLookup(() => [CLAUDE_PROVIDER])
  const providers: ProviderLookup = {
    providersOf: (machineId) => source.providersOf(machineId),
    capabilitiesOf: (machineId, provider) => source.capabilitiesOf(machineId, provider),
    canLaunch: (machineId, provider) => source.canLaunch(machineId, provider),
    providerLabel: (machineId, provider) => source.providerLabel(machineId, provider),
  }
  const make = (store: Store) =>
    createSessionDirectory({
      store,
      records: base.records,
      clock: env.clock,
      favorites: (id) => favorites.get(id) ?? [],
      providers,
    })
  return {
    ...base,
    machines,
    favorites,
    directory: await make(base.store),
    reopen: () => make(base.store),
    useProviders: (lookup) => {
      source = lookup
    },
  }
}
