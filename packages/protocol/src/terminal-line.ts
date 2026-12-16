const UNSAFE_CHARACTER = /[\p{Cc}\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/u

export type TerminalLine = { kind: 'run' | 'typed'; line: string } | { kind: 'empty' }

export function isSingleLine(text: string): boolean {
  return !UNSAFE_CHARACTER.test(text)
}

export function terminalLineOf(text: string): TerminalLine | undefined {
  const trimmed = text.trim()
  if (trimmed === '!') return { kind: 'empty' }
  if (trimmed.startsWith('!')) return { kind: 'run', line: trimmed }
  if (!trimmed.startsWith('>')) return undefined
  const line = trimmed.slice(1).trim()
  return line === '' ? { kind: 'empty' } : { kind: 'typed', line }
}
