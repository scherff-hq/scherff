export const LONG_PRESS_MS = 500
export const MOVE_TOLERANCE = 8

export interface Point {
  x: number
  y: number
}

export type PressState = { phase: 'idle' } | { phase: 'down'; from: Point } | { phase: 'armed'; from: Point } | { phase: 'dragging'; from: Point }

export type PressInput = { type: 'down'; at: Point } | { type: 'move'; at: Point } | { type: 'hold' } | { type: 'up'; at?: Point } | { type: 'cancel' }

export type PressEffect = 'arm' | 'abort' | 'pickup' | 'drag' | 'menu' | 'drop' | 'tap' | 'end'

export interface PressStep {
  state: PressState
  effect?: PressEffect
}

export const IDLE: PressState = { phase: 'idle' }

export function moved(from: Point, to: Point): boolean {
  return Math.abs(to.x - from.x) > MOVE_TOLERANCE || Math.abs(to.y - from.y) > MOVE_TOLERANCE
}

export function reducePress(state: PressState, input: PressInput): PressStep {
  if (input.type === 'cancel') return { state: IDLE, ...(state.phase === 'dragging' ? { effect: 'end' as const } : {}) }
  if (input.type === 'down') return { state: { phase: 'down', from: input.at } }
  if (state.phase === 'idle') return { state }
  if (input.type === 'hold') return state.phase === 'down' ? { state: { phase: 'armed', from: state.from }, effect: 'arm' } : { state }
  if (input.type === 'move') {
    if (state.phase === 'down') return moved(state.from, input.at) ? { state: IDLE, effect: 'abort' } : { state }
    if (state.phase === 'armed') return moved(state.from, input.at) ? { state: { phase: 'dragging', from: state.from }, effect: 'pickup' } : { state }
    return { state, effect: 'drag' }
  }
  if (state.phase === 'down') return { state: IDLE, effect: 'tap' }
  if (state.phase === 'armed') return { state: IDLE, effect: 'menu' }
  return { state: IDLE, effect: 'drop' }
}

export const EDGE_ZONE = 64
const EDGE_SPEED = 14

export function edgeScroll(pageY: number, top: number, height: number): number {
  const into = pageY - top
  if (into < EDGE_ZONE) return -Math.ceil((EDGE_SPEED * (EDGE_ZONE - Math.max(into, 0))) / EDGE_ZONE)
  const rest = top + height - pageY
  if (rest < EDGE_ZONE) return Math.ceil((EDGE_SPEED * (EDGE_ZONE - Math.max(rest, 0))) / EDGE_ZONE)
  return 0
}

export const DWELL_OPEN_MS = 600
