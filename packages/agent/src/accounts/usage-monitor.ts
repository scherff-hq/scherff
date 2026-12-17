import { realClock, type Clock } from '../util/clock'
import type { Account } from './accounts'
import type { Usage, UsageWindow } from './usage-probe'

export const USAGE_TTL_MS = 5 * 60_000
export const USAGE_FAIL_TTL_MS = 60_000

interface Entry {
  usage: Usage | undefined
  until: number
}

export interface UsageMonitorDeps {
  probe(account: Account): Promise<Usage | undefined>
  clock?: Clock
  onChange?(): void
  onError?(e: unknown): void
}

function windowKey(w: UsageWindow | undefined): string {
  if (!w) return ''
  const minute = w.resetsAt === undefined ? '' : String(Math.floor(Date.parse(w.resetsAt) / 60_000))
  return `${String(Math.round(w.utilization))}@${minute}`
}

export function usageKey(usage: Usage | undefined): string {
  const limits = (usage?.limits ?? []).map((l) => `${l.id}=${windowKey(l)}`).join(',')
  return `${windowKey(usage?.fiveHour)}|${windowKey(usage?.sevenDay)}|${limits}|${usage?.plan ?? ''}`
}

export class UsageMonitor {
  private clock: Clock
  private cache = new Map<string, Entry>()
  private inflight = new Map<string, Promise<void>>()

  constructor(private deps: UsageMonitorDeps) {
    this.clock = deps.clock ?? realClock
  }

  get(accountId: string): Usage | undefined {
    return this.cache.get(accountId)?.usage
  }

  missing(accountId: string): boolean {
    const entry = this.cache.get(accountId)
    return entry !== undefined && entry.usage === undefined
  }

  probed(accountId: string): boolean {
    return this.cache.has(accountId)
  }

  refresh(accounts: Account[], force = false): void {
    const ids = new Set(accounts.map((a) => a.id))
    for (const id of [...this.cache.keys()]) if (!ids.has(id)) this.cache.delete(id)
    const now = this.clock.now()
    for (const account of accounts) {
      const entry = this.cache.get(account.id)
      if (this.inflight.has(account.id) || (!force && entry && now < entry.until)) continue
      this.inflight.set(account.id, this.run(account))
    }
  }

  async settled(): Promise<void> {
    while (this.inflight.size) await Promise.all([...this.inflight.values()])
  }

  private async run(account: Account): Promise<void> {
    let usage: Usage | undefined
    try {
      usage = await this.deps.probe(account)
    } catch (e) {
      this.deps.onError?.(e)
    }
    const previous = this.cache.get(account.id)
    this.cache.set(account.id, { usage, until: this.clock.now() + (usage ? USAGE_TTL_MS : USAGE_FAIL_TTL_MS) })
    this.inflight.delete(account.id)
    if (previous && usageKey(previous.usage) === usageKey(usage)) return
    try {
      this.deps.onChange?.()
    } catch (e) {
      this.deps.onError?.(e)
    }
  }
}
