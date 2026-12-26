export interface FloatRect {
  x: number
  y: number
  width: number
  height: number
}

export type FloatPlace = { left: number; maxHeight: number } & ({ top: number } | { bottom: number })

export const FLOAT_MAX = 292
const GAP = 4
const EDGE = 8

export function placeFloat(row: FloatRect, host: FloatRect, wanted: number, insets: { top: number; bottom: number }): FloatPlace {
  const top = row.y - host.y
  const under = top + row.height
  const above = top - GAP - EDGE - insets.top
  const below = host.height - under - GAP - EDGE - insets.bottom
  const up = below < Math.min(wanted, FLOAT_MAX) && above > below
  const shared = { left: row.x - host.x, maxHeight: Math.min(FLOAT_MAX, up ? above : below) }
  return up ? { ...shared, bottom: host.height - top + GAP } : { ...shared, top: under + GAP }
}
