import { select, setPanes } from '../state'
import type { State } from '../state'
import { PANES_MAX, mapPanes, paneIds, roomiest, withPane, withShare, withoutPane } from './tree'
import type { PanePath, PaneSpot, PaneTree } from './tree'

function shown(state: State): PaneTree | undefined {
  return state.panes ?? state.current
}

export function openPanes(state: State): string[] {
  const tree = shown(state)
  return tree === undefined ? [] : paneIds(tree)
}

export function canOpenBeside(state: State, id: string): boolean {
  const open = openPanes(state)
  return open.length > 0 && open.length < PANES_MAX && !open.includes(id)
}

export function openBeside(state: State, id: string): void {
  const tree = shown(state)
  if (tree === undefined || !canOpenBeside(state, id)) {
    select(state, id)
    return
  }
  const spot = roomiest(tree)
  setPanes(state, withPane(tree, spot.id, spot.edge, id), id)
}

export function closePane(state: State, id: string): void {
  const tree = shown(state)
  if (tree === undefined || !paneIds(tree).includes(id)) return
  const rest = withoutPane(tree, id)
  const [next] = rest === undefined ? [] : paneIds(rest)
  setPanes(state, rest, state.current === id ? next : state.current)
}

function swapped(tree: PaneTree, a: string, b: string): PaneTree {
  return mapPanes(tree, (id) => (id === a ? b : id === b ? a : id))
}

export function dropPane(state: State, id: string, target: string, spot: PaneSpot): void {
  const tree = shown(state)
  if (tree === undefined || id === target || !state.conversations.has(id)) return
  if (spot === 'center') {
    setPanes(state, swapped(tree, id, target), id)
    return
  }
  const rest = withoutPane(tree, id)
  if (rest === undefined || paneIds(rest).length >= PANES_MAX) return
  setPanes(state, withPane(rest, target, spot, id), id)
}

export function resizePanes(state: State, path: PanePath, share: number): void {
  if (state.panes === undefined) return
  setPanes(state, withShare(state.panes, path, share), state.current)
}

export function restorePanes(state: State, saved: PaneTree): void {
  if (state.current !== undefined || state.panes !== undefined) return
  const gone = paneIds(saved).filter((id) => !state.conversations.has(id))
  const tree = gone.reduce<PaneTree | undefined>((left, id) => (left === undefined ? undefined : withoutPane(left, id)), saved)
  if (tree === undefined || typeof tree === 'string') return
  setPanes(state, tree, paneIds(tree)[0])
}
