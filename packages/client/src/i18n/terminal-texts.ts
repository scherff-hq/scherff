export const TERMINAL_KEYS = [
  'term.pop_out',
  'term.expand',
  'term.collapse',
  'term.resize',
  'term.key_esc',
  'term.key_tab',
  'term.key_up',
  'term.key_down',
  'term.key_left',
  'term.key_right',
  'term.key_enter',
  'term.key_ctrlc',
] as const

type TerminalKey = (typeof TERMINAL_KEYS)[number]

export const terminalEn: Record<TerminalKey, string> = {
  'term.pop_out': 'Pop out terminal',
  'term.expand': 'Full screen',
  'term.collapse': 'Exit full screen',
  'term.resize': 'Resize terminal',
  'term.key_esc': 'Esc',
  'term.key_tab': 'Tab',
  'term.key_up': '↑',
  'term.key_down': '↓',
  'term.key_left': '←',
  'term.key_right': '→',
  'term.key_enter': 'Enter',
  'term.key_ctrlc': 'Ctrl-C',
}

export const terminalTr: Record<TerminalKey, string> = {
  'term.pop_out': 'Terminali ayrı pencerede aç',
  'term.expand': 'Tam ekran',
  'term.collapse': 'Tam ekrandan çık',
  'term.resize': 'Terminali yeniden boyutlandır',
  'term.key_esc': 'Esc',
  'term.key_tab': 'Tab',
  'term.key_up': '↑',
  'term.key_down': '↓',
  'term.key_left': '←',
  'term.key_right': '→',
  'term.key_enter': 'Enter',
  'term.key_ctrlc': 'Ctrl-C',
}
