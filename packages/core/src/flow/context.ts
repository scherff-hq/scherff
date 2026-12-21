import type { MachineFavorite, ProviderAccount } from '@scherff/protocol'
import type { ActionButton, Author, Block, Message } from '@scherff/sdk'
import type { Records } from '../bus/records'
import { accountLabel } from '../control/common'
import type { HubSession, SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Machine } from '../wire/machine-registry'

export interface FlowDeps {
  store: Store
  records: Records
  directory: SessionDirectory
  machines: () => Promise<Machine[]>
  accounts: (machineId: string, provider: string) => ProviderAccount[]
  favorites: (machineId: string) => MachineFavorite[]
  isOnline: (machineId: string) => boolean
}

export interface Post {
  author?: Author
  blocks: Block[]
  actions?: ActionButton[][]
  notify?: boolean
  origin?: string
}

export interface SessionAccount {
  id: string
  label: string
  switchable: boolean
}

export async function post(deps: FlowDeps, s: HubSession, input: Post): Promise<Message | undefined> {
  if (s.conversationId === undefined || deps.directory.isStale(s)) return undefined
  return deps.records.createMessage({
    conversationId: s.conversationId,
    author: input.author ?? { kind: 'session' },
    blocks: input.blocks,
    ...(input.actions === undefined ? {} : { actions: input.actions }),
    notify: input.notify ?? false,
    ...(input.origin === undefined ? {} : { origin: input.origin }),
  })
}

export async function loud(deps: FlowDeps): Promise<boolean> {
  return (await deps.store.settings.mode()) === 'away'
}

export function sessionAccount(deps: Pick<FlowDeps, 'accounts' | 'directory'>, s: HubSession): SessionAccount | undefined {
  if (!deps.directory.providers.capabilitiesOf(s.machineId, s.provider).accounts) return undefined
  const list = deps.accounts(s.machineId, s.provider)
  if (list.length === 0) return undefined
  const stored = s.sessionId === undefined ? undefined : deps.directory.accountOf(s.sessionId)
  const id = s.account ?? stored ?? list.find((a) => a.isDefault)?.id
  if (id === undefined) return undefined
  const account = list.find((a) => a.id === id)
  return { id, label: account === undefined ? id : accountLabel(account), switchable: list.length > 1 }
}

export interface ContinueTarget {
  provider: string
  accountId?: string
  label: string
}

export function continueTargets(deps: Pick<FlowDeps, 'accounts' | 'directory'>, s: HubSession): ContinueTarget[] {
  const { providers } = deps.directory
  const current = sessionAccount(deps, s)?.id
  const targets: ContinueTarget[] = []
  for (const info of providers.providersOf(s.machineId)) {
    if (!info.capabilities.rollover) continue
    const list = info.capabilities.accounts ? deps.accounts(s.machineId, info.id) : []
    if (list.length === 0) {
      if (info.id !== s.provider) targets.push({ provider: info.id, label: info.label })
      continue
    }
    if (info.id === s.provider && current === undefined) continue
    for (const account of list) {
      if (account.loggedIn === false) continue
      if (info.id === s.provider && account.id === current) continue
      targets.push({ provider: info.id, accountId: account.id, label: `${info.label} · ${accountLabel(account)}` })
    }
  }
  return targets
}
