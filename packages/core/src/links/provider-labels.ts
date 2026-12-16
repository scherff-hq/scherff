import type { ProviderInfo } from '@scherff/protocol'
import { z } from 'zod'

const PROVIDER_LABELS_KEY = 'provider.labels'

const storedSchema = z.record(z.string(), z.record(z.string(), z.string()))

export interface ProviderLabelStore {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
}

type Known = Record<string, Record<string, string>>

function parse(raw: string | undefined): Known {
  if (raw === undefined) return {}
  try {
    const parsed = storedSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

export class ProviderLabels {
  private constructor(
    private known: Known,
    private readonly store: ProviderLabelStore | undefined,
  ) {}

  static async load(store?: ProviderLabelStore): Promise<ProviderLabels> {
    return new ProviderLabels(store === undefined ? {} : parse(await store.get(PROVIDER_LABELS_KEY)), store)
  }

  static memory(): ProviderLabels {
    return new ProviderLabels({}, undefined)
  }

  labelOf(machineId: string, provider: string): string | undefined {
    return this.known[machineId]?.[provider]
  }

  labelsOf(machineId: string): Record<string, string> {
    return { ...this.known[machineId] }
  }

  async remember(machineId: string, providers: readonly ProviderInfo[]): Promise<void> {
    const next = Object.fromEntries(providers.map((p) => [p.id, p.label]))
    const before = this.known[machineId] ?? {}
    const merged = { ...before, ...next }
    if (JSON.stringify(merged) === JSON.stringify(before)) return
    this.known = { ...this.known, [machineId]: merged }
    await this.store?.set(PROVIDER_LABELS_KEY, JSON.stringify(this.known))
  }
}
