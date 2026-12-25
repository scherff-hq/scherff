import type { ProviderAccount } from '@scherff/protocol'
import { sessionAccount } from '../flow/context'
import { failureOf, liveSession, OK, refuse } from '../input/common'
import type { ActionHandler } from '../input/common'
import type { Links } from '../links/links'
import type { HubSession, SessionDirectory } from '../sessions/directory'
import type { ControlDeps } from './common'

const lastKey = (machineId: string, provider: string, accountId: string): string => `lastModel.${machineId}.${provider}.${accountId}`

export function lastModel(deps: Pick<ControlDeps, 'store'>, machineId: string, provider: string, accountId: string): Promise<string | undefined> {
  return deps.store.settings.get(lastKey(machineId, provider, accountId))
}

export async function rememberModel(deps: Pick<ControlDeps, 'store'>, machineId: string, account: ProviderAccount, model: string | undefined): Promise<void> {
  if (account.models === undefined || (model !== undefined && !account.models.some((m) => m.id === model))) return
  const key = lastKey(machineId, account.provider, account.id)
  if (model === undefined) await deps.store.settings.remove(key)
  else await deps.store.settings.set(key, model)
}

export async function forgetModel(deps: Pick<ControlDeps, 'store'>, machineId: string, provider: string, accountId: string): Promise<void> {
  await deps.store.settings.remove(lastKey(machineId, provider, accountId))
}

export function accountOfSession(links: Links, directory: SessionDirectory, s: HubSession): ProviderAccount | undefined {
  const id = sessionAccount({ accounts: (m, p) => links.accounts(m, p), directory }, s)?.id
  return links.accounts(s.machineId, s.provider).find((a) => a.id === id)
}

export function setModelAction(deps: ControlDeps): ActionHandler<'session.setModel'> {
  return async (action) => {
    const s = liveSession(deps.directory, action.conversationId)
    if (s === undefined) return refuse('session_ended')
    const account = accountOfSession(deps.links, deps.directory, s)
    if (account?.models?.some((m) => m.id === action.model) !== true) return refuse('action_stale')
    if (s.status !== 'idle') return refuse('session_busy')
    try {
      await deps.links.command(s.machineId, 'setModel', { tag: s.tag, model: action.model })
    } catch (e) {
      return failureOf(e, deps.log('control'))
    }
    await rememberModel(deps, s.machineId, account, action.model)
    deps.refresh()
    return OK
  }
}
