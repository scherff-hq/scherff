import { RpcError } from '@scherff/protocol'
import type { ProviderAccount } from '@scherff/protocol'
import type { NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import type { EventBus } from '../bus/event-bus'
import type { Records } from '../bus/records'
import type { QuotaConfig } from '../config/hub-config'
import { refuse } from '../input/common'
import type { Refusal } from '../input/common'
import type { Links } from '../links/links'
import { DEFAULT_PROVIDER } from '../providers'
import { maskSecrets } from '../util/log'
import type { SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine } from '../wire/machine-registry'
import { noticeBlock } from './chat'
import type { ControlChat } from './chat'

export interface IdleConfig {
  closeMinutes: number
  warnMinutes: number
}

export interface ControlConfig {
  idle?: IdleConfig
  quota: QuotaConfig
  agent: { path: string; url?: string }
  syncTimeoutSeconds?: number
}

export class Tracker {
  private readonly running = new Set<Promise<void>>()

  constructor(private readonly onError: (e: unknown) => void) {}

  track(work: Promise<void>): void {
    const run = work.catch(this.onError).finally(() => this.running.delete(run))
    this.running.add(run)
  }

  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running])
  }
}

export interface ControlDeps {
  store: Store
  records: Records
  directory: SessionDirectory
  bus: EventBus
  clock: Clock
  links: Links
  machines: () => Promise<Machine[]>
  config: ControlConfig
  chat: ControlChat
  tracker: Tracker
  refresh: () => void
  log: (scope: string) => (e: unknown) => void
}

export function maskedReason(e: unknown): string {
  if (e instanceof RpcError && e.error !== undefined) return maskSecrets(e.error.detail ?? e.error.code)
  return maskSecrets(e instanceof Error ? e.message : String(e))
}

export function accountLabel(account: ProviderAccount): string {
  return account.label ?? account.email ?? account.id
}

export function isRefusal(value: Machine | Refusal): value is Refusal {
  return 'ok' in value
}

export async function target(deps: ControlDeps, machineId: string): Promise<Machine | Refusal> {
  const machine = (await deps.machines()).find((m) => m.id === machineId)
  if (machine === undefined) return refuse('no_machine')
  return deps.links.isOnline(machineId) ? machine : refuse('offline')
}

export async function inConversation(deps: ControlDeps, conversationId: Ulid, code: NoticeCode, params?: NoticeParams, notify = false): Promise<void> {
  await deps.records.createMessage({ conversationId, author: { kind: 'system' }, blocks: [noticeBlock(code, params)], notify })
}

export async function settleLoginOffers(deps: ControlDeps, machineId: string, provider: string): Promise<void> {
  const messages = await deps.store.messages.page(await deps.chat.conversationId(), { limit: 200 })
  for (const message of messages) {
    if (message.deletedAt !== undefined) continue
    const offers = message.actions.some((row) =>
      row.some((b) => b.action.type === 'provider.login' && b.action.machineId === machineId && b.action.provider === provider),
    )
    if (offers) await deps.records.updateMessage(message.id, { actions: [] })
  }
}

const lastKey = (machineId: string, provider: string): string =>
  provider === DEFAULT_PROVIDER ? `lastAccount.${machineId}` : `lastAccount.${machineId}.${provider}`

export async function rememberAccount(deps: ControlDeps, machineId: string, account: ProviderAccount, provider: string): Promise<void> {
  if (account.api !== undefined) return
  await deps.store.settings.set(lastKey(machineId, provider), account.id)
}

export async function forgetAccount(deps: ControlDeps, machineId: string, accountId: string, provider: string): Promise<void> {
  const key = lastKey(machineId, provider)
  if ((await deps.store.settings.get(key)) === accountId) await deps.store.settings.remove(key)
}

export function lastAccount(deps: Pick<ControlDeps, 'store'>, machineId: string, provider: string): Promise<string | undefined> {
  return deps.store.settings.get(lastKey(machineId, provider))
}

export async function chosenAccount(
  deps: Pick<ControlDeps, 'store'>,
  machineId: string,
  list: ProviderAccount[],
  provider: string,
): Promise<ProviderAccount | undefined> {
  if (list.length <= 1) return list[0]?.api === undefined ? list[0] : undefined
  const last = await lastAccount(deps, machineId, provider)
  const remembered = list.find((a) => a.id === last && a.loggedIn !== false && a.api === undefined)
  if (remembered !== undefined) return remembered
  const standard = list.find((a) => a.isDefault)
  return standard?.loggedIn === false ? list.find((a) => a.loggedIn !== false && a.api === undefined) : undefined
}
