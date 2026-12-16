import type { Message } from '@scherff/sdk/browser'

export const WINDOW = 20

const OPEN_SLACK = 10
const GROUP_GAP_MS = 5 * 60_000

export interface GroupFlags {
  first: boolean
  last: boolean
}

export function dayKey(ms: number): string {
  const date = new Date(ms)
  return `${String(date.getFullYear())}-${String(date.getMonth())}-${String(date.getDate())}`
}

export function openStart(length: number): number {
  return length > WINDOW + OPEN_SLACK ? length - WINDOW : 0
}

export function growStart(from: number): number {
  return Math.max(0, from - WINDOW)
}

function sameAuthor(a: Message['author'], b: Message['author']): boolean {
  if (a.kind !== b.kind) return false
  return a.kind !== 'plugin' || (b.kind === 'plugin' && a.plugin === b.plugin)
}

function joins(a: Message, b: Message): boolean {
  return sameAuthor(a.author, b.author) && dayKey(a.createdAt) === dayKey(b.createdAt) && Math.abs(b.createdAt - a.createdAt) <= GROUP_GAP_MS
}

export function groupFlags(list: Message[], at: number): GroupFlags {
  const message = list[at]
  const before = list[at - 1]
  const after = list[at + 1]
  if (message === undefined) return { first: true, last: true }
  return { first: before === undefined || !joins(before, message), last: after === undefined || !joins(message, after) }
}
