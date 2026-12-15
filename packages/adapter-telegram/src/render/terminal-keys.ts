import { TERMINAL_KEYS } from '@scherff/protocol'
import type { Keyboard } from '../bot/api'

export const REFRESH_KEY = 'r'

const GLYPHS: Record<(typeof TERMINAL_KEYS)[number], string> = {
  Up: '↑',
  Down: '↓',
  Enter: '⏎',
  Escape: 'Esc',
  Tab: '⇥',
  BSpace: '⌫',
}

function terminalKeyData(conversationId: string, key: string): string {
  return `t:${conversationId}:${key}`
}

export function terminalKeyRows(conversationId: string): Keyboard {
  return [
    TERMINAL_KEYS.map((key) => ({ text: GLYPHS[key], data: terminalKeyData(conversationId, key) })),
    [{ text: '🔄', data: terminalKeyData(conversationId, REFRESH_KEY) }],
  ]
}
