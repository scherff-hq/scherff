import { isSingleLine, terminalLineOf } from '@scherff/protocol/terminal-line'
import type { Action } from '@scherff/sdk/browser'
import type { State } from '../state'

const SHELL_LANGUAGES = new Set(['bash', 'sh', 'zsh', 'shell', 'console'])
const FIRST_WORD = /^\S*/
const CONSOLE_PROMPT = /^\$(\s+|$)/

export function runLineOf(text: string): string | undefined {
  const input = terminalLineOf(text)
  return input?.kind === 'run' && isSingleLine(input.line) ? input.line : undefined
}

export function codeRunLine(language: string | undefined, code: string): string | undefined {
  const name = FIRST_WORD.exec(language ?? '')?.[0]?.toLowerCase() ?? ''
  if (!SHELL_LANGUAGES.has(name)) return undefined
  const command = (name === 'console' ? code.trim().replace(CONSOLE_PROMPT, '') : code).trim()
  return command.startsWith('!') ? undefined : runLineOf(`!${command}`)
}

export function canRunInTerminal(state: State, conversationId: string): boolean {
  return state.dashboard?.sessions.some((entry) => entry.conversationId === conversationId && entry.capabilities.terminal) === true
}

export function runAction(conversationId: string, line: string): Action {
  return { type: 'session.terminal', conversationId, run: line }
}
