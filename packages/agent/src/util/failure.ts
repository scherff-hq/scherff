import type { AgentError, AgentErrorCode } from '@scherff/protocol'
import { errorText } from './exec'

export type FailureParams = Record<string, string | number>

export class AgentFailure extends Error {
  readonly code: AgentErrorCode
  readonly params: FailureParams | undefined
  readonly detail: string | undefined

  constructor(code: AgentErrorCode, params?: FailureParams, detail?: string, options?: ErrorOptions) {
    super(code, options)
    this.name = 'AgentFailure'
    this.code = code
    this.params = params
    this.detail = detail
  }
}

export function agentErrorOf(e: unknown): AgentError {
  if (!(e instanceof AgentFailure)) return { code: 'internal', detail: errorText(e) }
  return {
    code: e.code,
    ...(e.params === undefined ? {} : { params: e.params }),
    ...(e.detail === undefined ? {} : { detail: e.detail }),
  }
}
