import type { HookEvent } from './events'

export const SUBAGENT_TRANSCRIPT = /[\\/]subagents[\\/][^\\/]+$/

export function isSubagentEvent(ev: HookEvent): boolean {
  if (ev.agent_id !== undefined && ev.agent_id !== '') return true
  return ev.transcript_path !== undefined && SUBAGENT_TRANSCRIPT.test(ev.transcript_path)
}
