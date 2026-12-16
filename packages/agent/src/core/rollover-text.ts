import { join } from 'node:path'
import type { z } from 'zod'
import type { rolloverConfigSchema } from '../config/agent-config'

export type RolloverConfig = z.infer<typeof rolloverConfigSchema>

export function needsRollover(contextUsed: number | undefined, cfg: RolloverConfig): boolean {
  return contextUsed !== undefined && contextUsed >= cfg.thresholdTokens
}

export function needsSubagentRollover(used: number | undefined, cfg: RolloverConfig): boolean {
  return used !== undefined && used >= (cfg.subagentThresholdTokens ?? cfg.thresholdTokens)
}

export type InstructionReason = 'size' | 'continue'

export type NoteChannel = { kind: 'file'; path: string } | { kind: 'tool' }

const NOTE_CONTENT = 'where things stand, the next step, the decisions and rules that still hold, and paths, branches and hosts'
const WAIT_FOR_AGENTS = 'If background agents are still running, wait for their completion notifications and put their results in the note before calling it.'

const REASON_TEXT: Record<InstructionReason, string> = {
  size: 'Your context is getting large.',
  continue: 'The user wants to continue this work in a fresh session.',
}

export function instructionText(reason: InstructionReason, channel: NoteChannel): string {
  const how =
    channel.kind === 'file'
      ? `Write a self-contained handoff note to ${channel.path}: ${NOTE_CONTENT}. Then call the handoff tool with that path and do nothing else after it.`
      : `Write a self-contained handoff note: ${NOTE_CONTENT}. Do not write it to a file. Call the handoff tool with the full note text in its note argument and do nothing else after it.`
  return `${REASON_TEXT[reason]} ${how} ${WAIT_FOR_AGENTS}`
}

export function notePathFor(scherffHome: string, tag: string): string {
  return join(scherffHome, 'handoff', `${tag}.md`)
}

export function subagentNotePathFor(scherffHome: string, tag: string, agentId: string): string {
  return join(scherffHome, 'handoff', `${tag}-${agentId}.md`)
}

export function subagentInstructionText(agentId: string, description: string, used: number, notePath: string): string {
  return `Background sub-agent ${agentId} ("${description}") has used ${String(used)} tokens of its context. Ask it how much of its task is left. If only a little is left, let it finish without splitting. Otherwise send it a message to stop at a safe point, commit or save its work, and write a handoff file to ${notePath}: what is done, what is left, the decisions made, and the file paths involved. When it reports back, start a fresh sub-agent with the same brief plus that handoff file.`
}
