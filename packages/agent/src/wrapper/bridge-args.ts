import { realpathSync } from 'node:fs'

const OFF_FLAGS = new Set(['-p', '--print', '--bg', '--background', '-v', '--version', '-h', '--help', '--cloud', '--teleport'])

const SUBCOMMANDS = new Set([
  'attach',
  'agents',
  'logs',
  'respawn',
  'rm',
  'stop',
  'kill',
  'mcp',
  'plugin',
  'plugins',
  'update',
  'doctor',
  'install',
  'config',
  'purge',
  'ultrareview',
  'setup-token',
  'auth',
  'auto-mode',
  'gateway',
  'import',
  'upgrade',
])

export const VALUE_FLAGS = new Set([
  '-n',
  '--name',
  '-r',
  '--resume',
  '--model',
  '--permission-mode',
  '--add-dir',
  '--session-id',
  '--append-system-prompt',
  '--system-prompt',
  '--settings',
  '--mcp-config',
  '--allowedTools',
  '--allowed-tools',
  '--disallowedTools',
  '--disallowed-tools',
  '--effort',
  '--fallback-model',
  '--agent',
  '--agents',
  '--plugin-dir',
  '--output-format',
  '--input-format',
  '--max-turns',
  '--betas',
  '--tools',
  '--file',
  '--json-schema',
  '--max-budget-usd',
  '--debug-file',
  '--autocompact',
  '--permission-prompts',
  '--plugin-url',
  '--environment',
  '--system-prompt-snapshot',
  '--remote-control-session-name-prefix',
  '--setting-sources',
  '--permission-prompt-tool',
  '--fork-session-name',
  '--worktree',
  '-w',
])

export function shouldBridge(argv: string[]): boolean {
  if (argv.some((a) => OFF_FLAGS.has(a))) return false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    if (a.startsWith('-')) {
      if (VALUE_FLAGS.has(a)) i++
      continue
    }
    return !SUBCOMMANDS.has(a)
  }
  return true
}

export function safeRealpath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

export function isSelf(claudePath: string, selfPath: string): boolean {
  return safeRealpath(claudePath) === safeRealpath(selfPath)
}
