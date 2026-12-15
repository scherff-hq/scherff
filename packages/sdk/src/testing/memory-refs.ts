import type { AdapterRefs, RefKind } from '../adapter'
import type { Ulid } from '../ids'

export function memoryRefs(): AdapterRefs {
  const rows = new Map<string, Map<Ulid, string>>()
  const kindRows = (kind: RefKind): Map<Ulid, string> => {
    const existing = rows.get(kind)
    if (existing !== undefined) return existing
    const created = new Map<Ulid, string>()
    rows.set(kind, created)
    return created
  }
  return {
    put(kind, coreId, externalId) {
      const map = kindRows(kind)
      for (const [id, external] of [...map]) if (external === externalId && id !== coreId) map.delete(id)
      map.set(coreId, externalId)
      return Promise.resolve()
    },
    external: (kind, coreId) => Promise.resolve(kindRows(kind).get(coreId)),
    core(kind, externalId) {
      for (const [id, external] of kindRows(kind)) if (external === externalId) return Promise.resolve(id)
      return Promise.resolve(undefined)
    },
    drop(kind, coreId) {
      kindRows(kind).delete(coreId)
      return Promise.resolve()
    },
  }
}
