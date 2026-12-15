import { machineFavoriteSchema } from '@scherff/protocol'
import type { MachineFavorite } from '@scherff/protocol'
import { z } from 'zod'
import type { Links } from '../links/links'
import type { Store } from '../store/store'
import type { Tracker } from '../control/common'

const listSchema = z.array(machineFavoriteSchema)

const keyOf = (machineId: string): string => `favorites.${machineId}`

export interface HandoffFavoritesDeps {
  store: Pick<Store, 'settings'>
  links: Pick<Links, 'favorites' | 'isOnline' | 'onMessage'>
  tracker: Tracker
}

export class HandoffFavorites {
  private chain: Promise<void> = Promise.resolve()

  constructor(private readonly deps: HandoffFavoritesDeps) {}

  attach(): () => void {
    const { links } = this.deps
    const stops = [
      links.onMessage('hello', (machineId, msg) => {
        this.save(machineId, msg.favorites)
      }),
      links.onMessage('favorites', (machineId, msg) => {
        this.save(machineId, msg.favorites)
      }),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }

  async of(machineId: string): Promise<MachineFavorite[]> {
    const { links } = this.deps
    const known = links.favorites(machineId)
    if (links.isOnline(machineId) || known.length > 0) return known
    return this.stored(machineId)
  }

  private save(machineId: string, favorites: MachineFavorite[]): void {
    const { settings } = this.deps.store
    this.chain = this.chain.then(() => settings.set(keyOf(machineId), JSON.stringify(favorites)))
    this.deps.tracker.track(this.chain)
  }

  private async stored(machineId: string): Promise<MachineFavorite[]> {
    const raw = await this.deps.store.settings.get(keyOf(machineId))
    if (raw === undefined) return []
    try {
      const parsed = listSchema.safeParse(JSON.parse(raw))
      return parsed.success ? parsed.data : []
    } catch {
      return []
    }
  }
}
