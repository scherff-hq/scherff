import type { WebKey } from '../i18n/keys'

export interface TerminalKey {
  id: string
  label: WebKey
  sequence: (applicationCursor: boolean) => string
}

const arrow =
  (letter: string) =>
  (applicationCursor: boolean): string =>
    `${applicationCursor ? '\x1bO' : '\x1b['}${letter}`

const fixed = (text: string) => (): string => text

export const TERMINAL_KEY_BAR: readonly TerminalKey[] = [
  { id: 'esc', label: 'term.key_esc', sequence: fixed('\x1b') },
  { id: 'tab', label: 'term.key_tab', sequence: fixed('\t') },
  { id: 'up', label: 'term.key_up', sequence: arrow('A') },
  { id: 'down', label: 'term.key_down', sequence: arrow('B') },
  { id: 'left', label: 'term.key_left', sequence: arrow('D') },
  { id: 'right', label: 'term.key_right', sequence: arrow('C') },
  { id: 'enter', label: 'term.key_enter', sequence: fixed('\r') },
  { id: 'ctrlc', label: 'term.key_ctrlc', sequence: fixed('\x03') },
]
