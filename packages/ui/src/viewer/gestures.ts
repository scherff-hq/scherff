import { DOUBLE_ZOOM, zoomAt } from './zoom'
import type { Box, Pan, Point, Size } from './zoom'

export interface Surface {
  now: () => number
  view: () => Size
  fit: () => Box
  pan: () => Pan
  set: (pan: Pan) => void
  lift: (dy: number) => void
  settle: () => void
}

interface WheelInput {
  dx: number
  dy: number
  mode: number
  ctrl: boolean
  at: Point
}

type Target = 'backdrop' | 'image'

export interface Gestures {
  wheel: (input: WheelInput) => void
  down: (id: number, at: Point, target: Target, touch: boolean) => void
  move: (id: number, at: Point) => void
  up: (id: number, at: Point, cancelled: boolean) => boolean
  canClose: () => boolean
}

const DOUBLE_TAP_MS = 300
const MOVE_SLOP = 2
const SWIPE_START = 8
const SWIPE_CLOSE_MIN = 80
const SWIPE_CLOSE_SHARE = 0.15
const LINE_PIXELS = 16
const WHEEL_RATE = 0.002
const PINCH_WHEEL_RATE = 0.01
const NOTCH = 50

interface Track {
  points: Map<number, Point>
  pinch: number
  moved: boolean
  onImage: boolean
  touch: boolean
  start: Point | undefined
  swiping: boolean
  lastTap: number | undefined
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function spread(track: Track): { a: Point; b: Point } | undefined {
  const [a, b] = [...track.points.values()]
  return a === undefined || b === undefined ? undefined : { a, b }
}

function zoomTo(s: Surface, at: Point, target: number): void {
  s.set(zoomAt(s.fit(), s.pan(), s.view(), at, target))
}

function wheel(s: Surface, input: WheelInput): void {
  const pan = s.pan()
  const unit = input.mode === 1 ? LINE_PIXELS : input.mode === 2 ? s.view().h : 1
  const dx = input.dx * unit
  const dy = input.dy * unit
  const trackpad = input.mode === 0 && (dx !== 0 || !Number.isInteger(dy) || Math.abs(dy) < NOTCH)
  if (pan.z > 1 && !input.ctrl && trackpad) {
    s.set({ z: pan.z, tx: pan.tx - dx, ty: pan.ty - dy })
    return
  }
  zoomTo(s, input.at, pan.z * Math.exp(-dy * (input.ctrl ? PINCH_WHEEL_RATE : WHEEL_RATE)))
}

function down(s: Surface, track: Track, id: number, at: Point, target: Target, touch: boolean): void {
  track.points.set(id, at)
  if (track.points.size === 1) {
    track.moved = false
    track.start = at
    track.touch = touch
  } else if (track.swiping) {
    track.swiping = false
    s.settle()
  }
  track.onImage = target === 'image'
  const pair = spread(track)
  if (pair !== undefined) track.pinch = distance(pair.a, pair.b)
}

function pinch(s: Surface, track: Track): void {
  const pair = spread(track)
  if (pair === undefined) return
  const dist = distance(pair.a, pair.b)
  if (track.pinch > 0) zoomTo(s, { x: (pair.a.x + pair.b.x) / 2, y: (pair.a.y + pair.b.y) / 2 }, s.pan().z * (dist / track.pinch))
  track.pinch = dist
  track.moved = true
}

function swipe(s: Surface, track: Track, at: Point): void {
  const { start } = track
  if (start === undefined) return
  const dy = at.y - start.y
  if (!track.swiping && (Math.abs(dy) < SWIPE_START || Math.abs(dy) <= Math.abs(at.x - start.x))) return
  track.swiping = true
  s.lift(dy)
}

function move(s: Surface, track: Track, id: number, at: Point): void {
  const last = track.points.get(id)
  if (last === undefined) return
  track.points.set(id, at)
  if (track.points.size === 2) {
    pinch(s, track)
    return
  }
  const dx = at.x - last.x
  const dy = at.y - last.y
  if (Math.abs(dx) + Math.abs(dy) > MOVE_SLOP) track.moved = true
  const pan = s.pan()
  if (pan.z > 1) s.set({ z: pan.z, tx: pan.tx + dx, ty: pan.ty + dy })
  else if (track.touch) swipe(s, track, at)
}

function tap(s: Surface, track: Track, at: Point): void {
  const now = s.now()
  if (track.lastTap === undefined || now - track.lastTap > DOUBLE_TAP_MS) {
    track.lastTap = now
    return
  }
  track.lastTap = undefined
  zoomTo(s, at, s.pan().z > 1 ? 1 : DOUBLE_ZOOM)
}

function swipeEnd(s: Surface, track: Track, at: Point, cancelled: boolean): boolean {
  track.swiping = false
  const dy = at.y - (track.start?.y ?? at.y)
  if (!cancelled && Math.abs(dy) >= Math.max(SWIPE_CLOSE_MIN, s.view().h * SWIPE_CLOSE_SHARE)) return true
  s.settle()
  return false
}

type Ended = 'swipe' | 'backdrop' | undefined

function up(s: Surface, track: Track, id: number, at: Point, cancelled: boolean): Ended {
  if (!track.points.delete(id)) return undefined
  track.pinch = 0
  if (track.points.size > 0) return undefined
  if (track.swiping) return swipeEnd(s, track, at, cancelled) ? 'swipe' : undefined
  if (cancelled || track.moved) return undefined
  if (track.onImage) tap(s, track, at)
  return track.onImage ? undefined : 'backdrop'
}

export function createGestures(s: Surface, onSwipeClose: () => void): Gestures {
  const track: Track = { points: new Map(), pinch: 0, moved: false, onImage: false, touch: false, start: undefined, swiping: false, lastTap: undefined }
  return {
    wheel: (input) => {
      wheel(s, input)
    },
    down: (id, at, target, touch) => {
      down(s, track, id, at, target, touch)
    },
    move: (id, at) => {
      move(s, track, id, at)
    },
    up: (id, at, cancelled) => {
      const ended = up(s, track, id, at, cancelled)
      if (ended === 'swipe') onSwipeClose()
      return ended === 'backdrop'
    },
    canClose: () => !track.moved && !track.onImage,
  }
}
