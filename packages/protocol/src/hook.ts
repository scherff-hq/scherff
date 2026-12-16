import type { HookEvent } from './events'

export const SUBAGENT_TRANSCRIPT = /[\\/]subagents[\\/][^\\/]+$/

const COMPUTER_USE_SKILL = 'computer-use'

export function asksForComputerUse(ev: HookEvent): boolean {
  if (ev.hook_event_name !== 'PreToolUse' || ev.tool_name !== 'Skill' || typeof ev.tool_input !== 'object' || ev.tool_input === null) return false
  const skill = (ev.tool_input as { skill?: unknown }).skill
  return typeof skill === 'string' && (skill === COMPUTER_USE_SKILL || skill.endsWith(`:${COMPUTER_USE_SKILL}`))
}

export function isSubagentEvent(ev: HookEvent): boolean {
  if (ev.agent_id !== undefined && ev.agent_id !== '') return true
  return ev.transcript_path !== undefined && SUBAGENT_TRANSCRIPT.test(ev.transcript_path)
}
