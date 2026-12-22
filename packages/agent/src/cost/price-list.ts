import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ConnectionKind } from '@scherff/protocol'
import { realClock, type Clock } from '../util/clock'
import { writeFileAtomic } from '../util/fs'

interface PriceTier {
  above: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface ModelPrice {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  tiers: PriceTier[]
}

export interface PricesConfig {
  url: string | null
  refreshHours: number
}

export interface PriceListDeps {
  home: string
  config: PricesConfig
  fetch: typeof fetch
  hasApi(): boolean
  clock?: Clock
  onError?(e: unknown): void
}

type Table = Record<string, ModelPrice>

interface Cache {
  fetchedAt: number
  kinds: Partial<Record<ConnectionKind, { models: Record<string, { cost: unknown }> }>>
}

const PROVIDER_OF: Partial<Record<ConnectionKind, string>> = { anthropic: 'anthropic' }
const FILE = 'prices.json'
const HOUR_MS = 3_600_000
const RETRY_MS = 900_000
const FETCH_TIMEOUT_MS = 60_000

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isRate = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const rateOr0 = (v: unknown): number | undefined => (v === undefined ? 0 : isRate(v) ? v : undefined)

function rates(raw: Record<string, unknown>): Omit<PriceTier, 'above'> | undefined {
  const cacheRead = rateOr0(raw.cache_read)
  const cacheWrite = rateOr0(raw.cache_write)
  if (!isRate(raw.input) || !isRate(raw.output) || cacheRead === undefined || cacheWrite === undefined) return undefined
  return { input: raw.input, output: raw.output, cacheRead, cacheWrite }
}

function tierOf(raw: unknown): PriceTier | undefined {
  if (!isRecord(raw) || !isRecord(raw.tier) || raw.tier.type !== 'context') return undefined
  const above = raw.tier.size
  const price = rates(raw)
  if (typeof above !== 'number' || !Number.isFinite(above) || above < 0 || price === undefined) return undefined
  return { above, ...price }
}

function parseModelPrice(cost: unknown): ModelPrice | undefined {
  if (!isRecord(cost)) return undefined
  const base = rates(cost)
  if (base === undefined) return undefined
  const tiers = Array.isArray(cost.tiers) ? cost.tiers.flatMap((t: unknown) => tierOf(t) ?? []) : []
  return { ...base, tiers }
}

function parseModels(raw: unknown): Table {
  const table: Table = {}
  if (!isRecord(raw)) return table
  for (const [id, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue
    const price = parseModelPrice(entry.cost)
    if (price !== undefined) table[id] = price
  }
  return table
}

function slim(raw: unknown): { models: Record<string, { cost: unknown }> } | undefined {
  if (!isRecord(raw) || !isRecord(raw.models)) return undefined
  const models: Record<string, { cost: unknown }> = {}
  for (const [id, entry] of Object.entries(raw.models)) if (isRecord(entry) && entry.cost !== undefined) models[id] = { cost: entry.cost }
  return { models }
}

function lookupCandidates(model: string): string[] {
  const noBracket = model.replace(/\[[^\]]*\]$/, '')
  const noDate = noBracket.replace(/-\d{8}$/, '')
  return [...new Set([model, noBracket, noDate])]
}

export class PriceList {
  private readonly clock: Clock
  private readonly tables = new Map<ConnectionKind, Table>()
  private fetchedAt: number | undefined
  private loaded = false
  private lastFailure: number | undefined
  private failing = false
  private running: Promise<void> | undefined

  constructor(private readonly deps: PriceListDeps) {
    this.clock = deps.clock ?? realClock
  }

  priceOf(kind: ConnectionKind, model: string): ModelPrice | undefined {
    this.load()
    const table = this.tables.get(kind)
    if (table === undefined) return undefined
    for (const id of lookupCandidates(model)) {
      const found = Object.hasOwn(table, id) ? table[id] : undefined
      if (found !== undefined) return found
    }
    return undefined
  }

  refresh(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = undefined
    })
    return this.running
  }

  private due(): boolean {
    const { url, refreshHours } = this.deps.config
    if (url === null || !this.deps.hasApi()) return false
    const now = this.clock.now()
    if (this.lastFailure !== undefined && now - this.lastFailure < RETRY_MS) return false
    this.load()
    return this.fetchedAt === undefined || now - this.fetchedAt >= refreshHours * HOUR_MS
  }

  private async run(): Promise<void> {
    if (!this.due()) return
    const url = this.deps.config.url
    if (url === null) return
    try {
      const response = await this.deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      if (!response.ok) throw new Error(`price list answered ${String(response.status)}`)
      const body: unknown = await response.json()
      this.accept(body)
      this.failing = false
      this.lastFailure = undefined
    } catch (e) {
      this.lastFailure = this.clock.now()
      if (!this.failing) this.deps.onError?.(e)
      this.failing = true
    }
  }

  private accept(body: unknown): void {
    const kinds: Cache['kinds'] = {}
    for (const [kind, provider] of Object.entries(PROVIDER_OF) as [ConnectionKind, string][]) {
      const part = isRecord(body) ? slim(body[provider]) : undefined
      if (part !== undefined) kinds[kind] = part
    }
    if (Object.keys(kinds).length === 0) throw new Error('price list has no known provider')
    const cache: Cache = { fetchedAt: this.clock.now(), kinds }
    writeFileAtomic(join(this.deps.home, FILE), JSON.stringify(cache), 0o600)
    this.apply(cache)
  }

  private apply(cache: Cache): void {
    this.tables.clear()
    for (const [kind, part] of Object.entries(cache.kinds) as [ConnectionKind, { models: unknown }][]) this.tables.set(kind, parseModels(part.models))
    this.fetchedAt = cache.fetchedAt
    this.loaded = true
  }

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    const file = join(this.deps.home, FILE)
    if (!existsSync(file)) return
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (!isRecord(raw) || typeof raw.fetchedAt !== 'number' || !isRecord(raw.kinds)) return
      const kinds: Cache['kinds'] = {}
      for (const kind of Object.keys(PROVIDER_OF) as ConnectionKind[]) {
        const part = slim(raw.kinds[kind])
        if (part !== undefined) kinds[kind] = part
      }
      this.apply({ fetchedAt: raw.fetchedAt, kinds })
    } catch {
      this.tables.clear()
    }
  }
}
