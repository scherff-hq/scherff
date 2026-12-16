const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\s{8}/u

export type TerminalLine = { kind: 'run' | 'typed'; line: string } | { kind: 'empty' }

export function isSingleLine(text: string): boolean {
  return !UNSAFE_TEXT.test(text)
}

export function terminalLineOf(text: string): TerminalLine | undefined {
  const trimmed = text.trim()
  if (trimmed === '!') return { kind: 'empty' }
  if (trimmed.startsWith('!')) return { kind: 'run', line: trimmed }
  if (!trimmed.startsWith('>')) return undefined
  const line = trimmed.slice(1).trim()
  return line === '' ? { kind: 'empty' } : { kind: 'typed', line }
}
