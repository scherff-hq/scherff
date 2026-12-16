import { DAY_IDLE_MS, DAY_MARGIN_TOP, PIN_TOP } from './constants'
import { topEdge } from './frames'
import type { Frames } from './frames'
import type { Row } from './rows'

export interface DayPin {
  key: string
  label: string
}

export function pinnedDay(rows: Row[], topKey: string | undefined, frames: Frames, viewport: number, offset: number): DayPin | undefined {
  if (viewport <= 0 || topKey === undefined) return undefined
  const start = rows.findIndex((row) => row.key === topKey)
  if (start < 0) return undefined
  for (let at = start; at < rows.length; at += 1) {
    const row = rows[at]
    if (row?.kind !== 'day') continue
    const frame = frames.get(row.key)
    if (frame !== undefined && topEdge(frame, viewport, offset) + DAY_MARGIN_TOP >= PIN_TOP) return undefined
    return { key: row.key, label: row.label }
  }
  return undefined
}

export interface Pin {
  get: () => DayPin | undefined
  set: (next: DayPin | undefined) => void
  reading: () => boolean
  touch: () => void
  hold: () => void
  release: () => void
  stop: () => void
  subscribe: (listener: () => void) => () => void
}

export function createPin(): Pin {
  let current: DayPin | undefined
  let reading = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of [...listeners]) listener()
  }
  const stop = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const touch = () => {
    stop()
    timer = setTimeout(() => {
      timer = undefined
      reading = false
      emit()
    }, DAY_IDLE_MS)
    if (reading) return
    reading = true
    emit()
  }
  return {
    get: () => current,
    set: (next) => {
      if (next?.key === current?.key) return
      current = next
      emit()
    },
    reading: () => reading,
    touch,
    hold: () => {
      if (reading) stop()
    },
    release: () => {
      if (reading) touch()
    },
    stop,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
