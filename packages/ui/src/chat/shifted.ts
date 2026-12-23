import { BOTTOM_SLACK } from './constants'

export interface Resized {
  before: number
  next: number
  scrollTop: number
  offset: number
  paneResized: boolean
}

export function keptOffset({ before, next, scrollTop, offset, paneResized }: Resized): number | undefined {
  if (before > 0 && paneResized && offset < BOTTOM_SLACK) return 0
  return shifted(before, next, scrollTop)
}

export function shifted(before: number, next: number, scrollTop: number): number | undefined {
  if (before <= 0 || next === before) return undefined
  return Math.max(0, scrollTop + before - next)
}
