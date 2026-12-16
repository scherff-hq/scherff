import type { Action } from '@scherff/sdk/browser'
import type { State } from '../state'

const RUN_PREFIX = '!'
const SHELL_LANGUAGES = new Set(['bash', 'sh', 'zsh', 'shell', 'console'])
const LINE_BREAK = /[\r\n]/
const FIRST_WORD = /^\S*/

export function runLineOf(text: string): string | undefined {
  const line = text.trim()
  return line.startsWith(RUN_PREFIX) && line.slice(RUN_PREFIX.length).trim() !== '' ? line : undefined
}

export function codeRunLine(language: string | undefined, code: string): string | undefined {
  const name = FIRST_WORD.exec(language ?? '')?.[0]?.toLowerCase() ?? ''
  const command = code.trim()
  if (command === '' || LINE_BREAK.test(command)) return undefined
  return name === '' || SHELL_LANGUAGES.has(name) ? `${RUN_PREFIX}${command}` : undefined
}

export function canRunInTerminal(state: State, conversationId: string): boolean {
  return state.dashboard?.sessions.some((entry) => entry.conversationId === conversationId && entry.capabilities.terminal) === true
}

export function runAction(conversationId: string, line: string): Action {
  return { type: 'session.terminal', conversationId, run: line }
}
