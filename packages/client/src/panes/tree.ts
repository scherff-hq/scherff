export type PaneAxis = 'row' | 'column'
export type PaneEdge = 'left' | 'right' | 'top' | 'bottom'
export type PaneSpot = PaneEdge | 'center'

export interface PaneSplit {
  axis: PaneAxis
  share: number
  first: PaneTree
  second: PaneTree
}

export type PaneTree = string | PaneSplit
export type PanePath = ('first' | 'second')[]

export interface PaneRect {
  left: number
  top: number
  width: number
  height: number
}

export interface PlacedPane {
  id: string
  rect: PaneRect
}

export interface PlacedSplit {
  path: PanePath
  split: PaneSplit
  rect: PaneRect
}

export const PANES_MAX = 4
export const PANE_MIN = { row: 300, column: 220 } as const
const HALF = 0.5
const TYPICAL_ASPECT = 1.4
const WHOLE: PaneRect = { left: 0, top: 0, width: 1, height: 1 }

export function paneIds(tree: PaneTree): string[] {
  return typeof tree === 'string' ? [tree] : [...paneIds(tree.first), ...paneIds(tree.second)]
}

export function mapPanes(tree: PaneTree, rename: (id: string) => string): PaneTree {
  if (typeof tree === 'string') return rename(tree)
  return { ...tree, first: mapPanes(tree.first, rename), second: mapPanes(tree.second, rename) }
}

export function withoutPane(tree: PaneTree, id: string): PaneTree | undefined {
  if (typeof tree === 'string') return tree === id ? undefined : tree
  const first = withoutPane(tree.first, id)
  const second = withoutPane(tree.second, id)
  if (first === undefined) return second
  if (second === undefined) return first
  return { ...tree, first, second }
}

export function withPane(tree: PaneTree, target: string, edge: PaneEdge, id: string): PaneTree {
  if (typeof tree !== 'string') return { ...tree, first: withPane(tree.first, target, edge, id), second: withPane(tree.second, target, edge, id) }
  if (tree !== target) return tree
  const axis: PaneAxis = edge === 'left' || edge === 'right' ? 'row' : 'column'
  const before = edge === 'left' || edge === 'top'
  return { axis, share: HALF, first: before ? id : tree, second: before ? tree : id }
}

export function withShare(tree: PaneTree, path: PanePath, share: number): PaneTree {
  if (typeof tree === 'string') return tree
  const [step, ...rest] = path
  return step === undefined ? { ...tree, share } : { ...tree, [step]: withShare(tree[step], rest, share) }
}

function halves({ axis, share }: PaneSplit, rect: PaneRect): [PaneRect, PaneRect] {
  if (axis === 'row') {
    const width = rect.width * share
    return [
      { ...rect, width },
      { ...rect, left: rect.left + width, width: rect.width - width },
    ]
  }
  const height = rect.height * share
  return [
    { ...rect, height },
    { ...rect, top: rect.top + height, height: rect.height - height },
  ]
}

export function placePanes(tree: PaneTree, rect: PaneRect = WHOLE, path: PanePath = []): { panes: PlacedPane[]; splits: PlacedSplit[] } {
  if (typeof tree === 'string') return { panes: [{ id: tree, rect }], splits: [] }
  const [one, two] = halves(tree, rect)
  const first = placePanes(tree.first, one, [...path, 'first'])
  const second = placePanes(tree.second, two, [...path, 'second'])
  return { panes: [...first.panes, ...second.panes], splits: [{ path, split: tree, rect }, ...first.splits, ...second.splits] }
}

export function leastSize(tree: PaneTree, axis: PaneAxis): number {
  if (typeof tree === 'string') return PANE_MIN[axis]
  const first = leastSize(tree.first, axis)
  const second = leastSize(tree.second, axis)
  return tree.axis === axis ? first + second : Math.max(first, second)
}

export function clampShare(split: PaneSplit, share: number, size: number): number {
  const least = leastSize(split.first, split.axis) / size
  const most = 1 - leastSize(split.second, split.axis) / size
  return least > most ? HALF : Math.min(Math.max(share, least), most)
}

export function fitPanes(tree: PaneTree, width: number, height: number): PaneTree {
  if (typeof tree === 'string') return tree
  const row = tree.axis === 'row'
  const share = clampShare(tree, tree.share, row ? width : height)
  const part = (of: number): [number, number] => (row ? [width * of, height] : [width, height * of])
  return { ...tree, share, first: fitPanes(tree.first, ...part(share)), second: fitPanes(tree.second, ...part(1 - share)) }
}

export function roomiest(tree: PaneTree): { id: string; edge: PaneEdge } {
  const [head, ...rest] = placePanes(tree).panes
  if (head === undefined) throw new Error('a pane tree has at least one pane')
  const area = ({ rect }: PlacedPane): number => Math.round(rect.width * rect.height * 1000)
  const { id, rect } = rest.reduce((best, next) => (area(next) > area(best) ? next : best), head)
  return { id, edge: rect.width * TYPICAL_ASPECT >= rect.height ? 'right' : 'bottom' }
}

function parsed(value: unknown): PaneTree | undefined {
  if (typeof value === 'string') return value
  if (typeof value !== 'object' || value === null) return undefined
  const { axis, share, first, second } = value as Record<string, unknown>
  if ((axis !== 'row' && axis !== 'column') || typeof share !== 'number' || !(share > 0 && share < 1)) return undefined
  const one = parsed(first)
  const two = parsed(second)
  return one === undefined || two === undefined ? undefined : { axis, share, first: one, second: two }
}

export function parsePanes(raw: string | null): PaneTree | undefined {
  if (raw === null) return undefined
  try {
    const tree = parsed(JSON.parse(raw))
    const ids = tree === undefined ? [] : paneIds(tree)
    return ids.length > PANES_MAX || new Set(ids).size !== ids.length ? undefined : tree
  } catch {
    return undefined
  }
}
