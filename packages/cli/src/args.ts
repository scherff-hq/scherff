export interface Parsed {
  words: string[]
  flags: Map<string, string | true>
}

const BOOLEAN_FLAGS = new Set(['dry-run', 'force'])

export function parseArgs(args: string[]): Parsed {
  const words: string[] = []
  const flags = new Map<string, string | true>()
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    if (!arg.startsWith('--')) {
      words.push(arg)
      continue
    }
    const name = arg.slice(2)
    const next = args[index + 1]
    if (BOOLEAN_FLAGS.has(name) || next === undefined || next.startsWith('--')) {
      flags.set(name, true)
    } else {
      flags.set(name, next)
      index += 1
    }
  }
  return { words, flags }
}

export function textFlag(parsed: Parsed, name: string, fallback?: string): string | undefined {
  const value = parsed.flags.get(name)
  return typeof value === 'string' && value !== '' ? value : fallback
}
