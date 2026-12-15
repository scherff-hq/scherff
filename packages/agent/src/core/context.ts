import type { AgentToHub } from '@scherff/protocol'
import type { Clock } from '../util/clock'
import type { AgentCoreDeps } from './deps'

export interface CoreContext {
  readonly deps: AgentCoreDeps
  readonly clock: Clock
  readonly budget: number
  newId(): string
  send(msg: AgentToHub): boolean
  isOpen(): boolean
  failed(e: unknown): void
}
