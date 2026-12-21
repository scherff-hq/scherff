const KEYS = { all: 'scherff.collapsed', live: 'scherff.collapsed.live', quota: 'scherff.collapsed.quota' } as const

export type Tab = keyof typeof KEYS

export interface Collapsed {
  has: (tab: Tab, id: string) => boolean
  toggle: (tab: Tab, id: string) => void
}

type Store = Pick<Storage, 'getItem' | 'setItem'> | undefined

function load(storage: Store, key: string): Set<string> {
  const ids = new Set<string>()
  try {
    const stored: unknown = JSON.parse(storage?.getItem(key) ?? '[]')
    if (Array.isArray(stored)) for (const id of stored) if (typeof id === 'string') ids.add(id)
  } catch {
    ids.clear()
  }
  return ids
}

export function createCollapsed(storage: Store): Collapsed {
  const sets = { all: load(storage, KEYS.all), live: load(storage, KEYS.live), quota: load(storage, KEYS.quota) }
  return {
    has: (tab, id) => sets[tab].has(id),
    toggle(tab, id) {
      const ids = sets[tab]
      if (!ids.delete(id)) ids.add(id)
      try {
        storage?.setItem(KEYS[tab], JSON.stringify([...ids]))
      } catch {
        return
      }
    },
  }
}
