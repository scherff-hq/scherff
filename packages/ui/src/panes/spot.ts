import { PANE_MIN } from '@scherff/client'
import type { PaneSpot } from '@scherff/client'

export const PANE_TYPE = 'application/x-scherff-conversation'
export const MOVE_TYPE = 'application/x-scherff-pane'
const EDGE_SHARE = 0.28

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export function spotAt(box: Box, x: number, y: number, full: boolean): PaneSpot {
  if (full) return 'center'
  const across = (x - box.left) / box.width
  const down = (y - box.top) / box.height
  const reach: [PaneSpot, number, boolean][] = [
    ['left', across, box.width >= 2 * PANE_MIN.row],
    ['right', 1 - across, box.width >= 2 * PANE_MIN.row],
    ['top', down, box.height >= 2 * PANE_MIN.column],
    ['bottom', 1 - down, box.height >= 2 * PANE_MIN.column],
  ]
  const near = reach.filter(([, distance, fits]) => fits && distance < EDGE_SHARE).sort((a, b) => a[1] - b[1])
  return near[0]?.[0] ?? 'center'
}
