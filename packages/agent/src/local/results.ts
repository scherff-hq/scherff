import type { AgentErrorCode } from '@scherff/protocol'

export interface FileResult {
  ok: boolean
  error?: AgentErrorCode
}

export interface HandoffResult {
  ok: boolean
  title?: string
  error?: AgentErrorCode
}
