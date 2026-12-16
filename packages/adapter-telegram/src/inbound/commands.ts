import type { Action, Ulid } from '@scherff/sdk'

const COMMAND = /^\/([a-z]+)(?:@\w+)?$/i

export function commandAction(text: string, conversationId: Ulid): Action | undefined {
  const name = COMMAND.exec(text.trim())?.[1]?.toLowerCase()
  if (name === 'kapat' || name === 'close') return { type: 'session.close', conversationId, confirm: false }
  if (name === 'ajanlar' || name === 'agents') return { type: 'session.subagents', conversationId }
  if (name === 'ekran' || name === 'screen') return { type: 'session.terminal', conversationId, screen: true }
  return undefined
}

export type TerminalLine = { kind: 'run' | 'typed'; line: string } | { kind: 'empty' }

export function terminalLine(text: string): TerminalLine | undefined {
  const trimmed = text.trim()
  if (trimmed === '!') return { kind: 'empty' }
  if (trimmed.startsWith('!')) return { kind: 'run', line: trimmed }
  if (!trimmed.startsWith('>')) return undefined
  const line = trimmed.slice(1).trim()
  return line === '' ? { kind: 'empty' } : { kind: 'typed', line }
}
