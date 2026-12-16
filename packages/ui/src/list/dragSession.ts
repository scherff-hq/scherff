import type { State } from '@scherff/client'
import { dropOf, edgeOf, hoverOf } from './drop'
import type { DropAction, Dragged, Mark, Target } from './drop'
import { DWELL_OPEN_MS, IDLE, edgeScroll, reducePress } from './press'
import type { PressEffect, PressInput, PressState } from './press'
import type { Schedule } from '../session'

export interface Slot {
  kind: 'conversation' | 'folder' | 'root'
  id: string
  top: number
  height: number
}

export interface Viewport {
  top: number
  height: number
  scroll: number
}

export interface SessionDeps {
  state: State
  schedule: Schedule
  slots: () => Slot[]
  viewport: () => Viewport
  scrollBy: (dy: number) => void
  isClosed: (folderId: string) => boolean
  open: (folderId: string) => void
  haptic: () => void
  lock: (locked: boolean) => void
  mark: (slot: Slot | undefined, mark: Mark | undefined) => void
  held: (item: Dragged | undefined) => void
  menu: (item: Dragged, at: { x: number; y: number }) => void
  drop: (action: DropAction) => void
}

export interface Gesture {
  input: (input: PressInput) => PressEffect | undefined
}

const TICK_MS = 16

export function targetAt(state: State, item: Dragged, slots: Slot[], viewport: Viewport, pageY: number): { slot: Slot; target: Target } | undefined {
  const y = pageY - viewport.top + viewport.scroll
  const slot = slots.find((candidate) => y >= candidate.top && y <= candidate.top + candidate.height)
  if (slot === undefined) return undefined
  if (slot.kind === 'root') return { slot, target: { kind: 'root' } }
  if (slot.kind === 'conversation') return { slot, target: { kind: 'conversation', id: slot.id } }
  return { slot, target: { kind: 'folder', id: slot.id, edge: edgeOf(item, y - slot.top, slot.height) } }
}

function dwellTarget(found: { target: Target } | undefined, mark: Mark | undefined): string | undefined {
  return found?.target.kind === 'folder' && found.target.edge === 'into' && mark !== undefined ? found.target.id : undefined
}

function createDwell(deps: SessionDeps): { at: (folderId: string | undefined) => void } {
  let cancel: (() => void) | undefined
  let current: string | undefined
  return {
    at(folderId) {
      if (folderId === current) return
      cancel?.()
      cancel = undefined
      current = folderId
      if (folderId !== undefined && deps.isClosed(folderId)) {
        cancel = deps.schedule(() => {
          deps.open(folderId)
        }, DWELL_OPEN_MS)
      }
    },
  }
}

function hoverAt(
  deps: SessionDeps,
  item: Dragged,
  y: number,
  dwell: { at: (folderId: string | undefined) => void },
): { slot: Slot; target: Target } | undefined {
  const found = targetAt(deps.state, item, deps.slots(), deps.viewport(), y)
  const mark = found === undefined ? undefined : hoverOf(deps.state, item, found.target)
  deps.mark(mark === undefined ? undefined : found?.slot, mark)
  dwell.at(dwellTarget(found, mark))
  return found
}

function createTicker(deps: SessionDeps, lastY: () => number, hover: () => void): { start: () => void; stop: () => void } {
  let cancel: (() => void) | undefined
  const tick = (): void => {
    const view = deps.viewport()
    const dy = edgeScroll(lastY(), view.top, view.height)
    if (dy !== 0) {
      deps.scrollBy(dy)
      hover()
    }
    cancel = deps.schedule(tick, TICK_MS)
  }
  return {
    start() {
      cancel = deps.schedule(tick, TICK_MS)
    },
    stop() {
      cancel?.()
      cancel = undefined
    },
  }
}

function release(deps: SessionDeps, ticker: { stop: () => void }, dwell: { at: (folderId: string | undefined) => void }): void {
  ticker.stop()
  dwell.at(undefined)
  deps.mark(undefined, undefined)
  deps.held(undefined)
  deps.lock(false)
}

export function createGesture(deps: SessionDeps, item: Dragged): Gesture {
  let state: PressState = IDLE
  let last = { x: 0, y: 0 }
  let hovered: { slot: Slot; target: Target } | undefined
  const dwell = createDwell(deps)
  const ticker = createTicker(
    deps,
    () => last.y,
    () => {
      hover()
    },
  )

  const finish = (): void => {
    release(deps, ticker, dwell)
  }

  const hover = (): void => {
    hovered = hoverAt(deps, item, last.y, dwell)
  }
  const effects: Partial<Record<PressEffect, () => void>> = {
    arm: () => {
      deps.haptic()
      deps.lock(true)
    },
    abort: () => {
      deps.lock(false)
    },
    pickup: () => {
      deps.held(item)
      hover()
      ticker.start()
    },
    drag: hover,
    menu: () => {
      deps.lock(false)
      deps.menu(item, last)
    },
    drop: () => {
      const found = hovered
      hovered = undefined
      finish()
      const action = found === undefined ? undefined : dropOf(deps.state, item, found.target)
      if (action !== undefined) deps.drop(action)
    },
    end: () => {
      hovered = undefined
      finish()
    },
  }

  return {
    input(input) {
      if (input.type === 'down' || input.type === 'move') last = input.at
      if (input.type === 'up' && input.at !== undefined) last = input.at
      const step = reducePress(state, input)
      state = step.state
      if (step.effect !== undefined) effects[step.effect]?.()
      return step.effect
    },
  }
}
