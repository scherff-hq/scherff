import type { MirrorEvent, PermissionRequest, Recap } from '@scherff/protocol'
import type { Clock } from '../util/clock'

export interface SessionHost {
  readonly clock: Clock
  readonly machine: string
  readonly flushMs: number
  readonly killMs: number
  readonly inboxDir: string | undefined
  newId(): string
  log(line: string): void
  hook(tag: string, name: string, fields: Record<string, unknown>, recap?: Recap): void
  mirror(tag: string, events: MirrorEvent[]): void
  permission(tag: string, request: PermissionRequest): void
  context(tag: string, used: number, size: number): void
  gone(tag: string): void
}
