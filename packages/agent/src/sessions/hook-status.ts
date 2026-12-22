import { asksForComputerUse } from '@scherff/protocol'
import type { HookEvent, SessionInfo } from '@scherff/protocol'

type SessionStatus = SessionInfo['status']

export { SUBAGENT_TRANSCRIPT, isSubagentEvent } from '@scherff/protocol'

export function statusAfterHook(ev: HookEvent, translated = false): SessionStatus | undefined {
  switch (ev.hook_event_name) {
    case 'SessionStart':
    case 'Stop':
      return 'idle'
    case 'StopFailure':
      return ev.error === 'rate_limit' && !translated ? undefined : 'idle'
    case 'UserPromptSubmit':
    case 'PostToolUse':
      return 'busy'
    case 'PreToolUse':
      return ev.tool_name === 'AskUserQuestion' || asksForComputerUse(ev) ? 'awaiting_answer' : 'busy'
    case 'PermissionRequest':
      return 'awaiting_permission'
    case 'SessionEnd':
      return 'ended'
    default:
      return undefined
  }
}

export type InputVerdict = 'ok' | 'busy' | 'awaiting' | 'ended'

export function inputVerdict(s: Pick<SessionInfo, 'status'> | undefined): InputVerdict {
  switch (s?.status) {
    case 'idle':
      return 'ok'
    case 'busy':
      return 'busy'
    case 'awaiting_permission':
    case 'awaiting_answer':
      return 'awaiting'
    default:
      return 'ended'
  }
}
