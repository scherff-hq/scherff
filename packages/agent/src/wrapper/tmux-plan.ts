import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { shouldBridge } from './bridge-args'

export const WRAPPED_ENV = 'SCHERFF_WRAPPED'
export const LAUNCH_FILE_ENV = 'SCHERFF_LAUNCH_FILE'

export interface TmuxOptions {
  tty: boolean
  tmux: string | undefined
  self: string[]
  cwd: string
  id: string
  launchFile: string
  prefix: string
}

export function tmuxPlan(argv: string[], env: Record<string, string | undefined>, o: TmuxOptions): string[][] | undefined {
  if (!o.tty || !o.tmux || !shouldBridge(argv)) return undefined
  if (env.TMUX || env[WRAPPED_ENV] === '1' || env.SCHERFF_LAUNCHED === '1') return undefined
  const name = `${o.prefix}${o.id}`
  return [
    [o.tmux, 'new-session', '-d', '-s', name, '-c', o.cwd, '-e', `${LAUNCH_FILE_ENV}=${o.launchFile}`, '-e', `${WRAPPED_ENV}=1`, ...o.self],
    [o.tmux, 'attach-session', '-t', `=${name}`, ';', 'set-option', '-t', `=${name}:`, 'destroy-unattached', 'on'],
  ]
}

export function tmuxKill(tmux: string, prefix: string, id: string): string[] {
  return [tmux, 'kill-session', '-t', `=${prefix}${id}`]
}

export function runTmuxPlan(plan: string[][], kill: string[], run: (cmd: string[]) => number): number {
  const [create, attach] = plan
  if (!create || !attach) return 1
  const created = run(create)
  if (created !== 0) return created
  const code = run(attach)
  if (code !== 0) run(kill)
  return code
}

export interface LaunchFile {
  env: Record<string, string>
  argv: string[]
}

export function writeLaunchFile(path: string, env: Record<string, string | undefined>, argv: string[]): void {
  const clean: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) if (value !== undefined) clean[key] = value
  const body: LaunchFile = { env: clean, argv }
  writeFileSync(path, JSON.stringify(body), { flag: 'wx', mode: 0o600 })
}

export function readLaunchFile(path: string): LaunchFile {
  const raw = readFileSync(path, 'utf8')
  unlinkSync(path)
  return JSON.parse(raw) as LaunchFile
}
