import { existsSync, readFileSync } from 'node:fs'

const ZOMBIE = 'Z'
const TICKS_PREFIX = 'ticks:'
const PS_PREFIX = 'ps:'
const STAT_FIRST_FIELD = 3
const STAT_START_FIELD = 22
const HAS_PROC = existsSync('/proc/self/stat')

export const PS_ENV = { LC_ALL: 'C', TZ: 'UTC' }

export interface Inspected {
  zombie: boolean
  start: string
}

export function parseProcStat(text: string): Inspected | undefined {
  const close = text.lastIndexOf(')')
  if (close < 0) return undefined
  const fields = text
    .slice(close + 1)
    .trim()
    .split(/\s+/)
  const state = fields[0]
  const ticks = fields[STAT_START_FIELD - STAT_FIRST_FIELD]
  if (state === undefined || ticks === undefined || !/^\d+$/.test(ticks)) return undefined
  return { zombie: state === ZOMBIE, start: `${TICKS_PREFIX}${ticks}` }
}

export function parsePs(text: string): Inspected | undefined {
  const trimmed = text.trim()
  const split = trimmed.search(/\s/)
  if (split < 0) return undefined
  return { zombie: trimmed.startsWith(ZOMBIE), start: `${PS_PREFIX}${trimmed.slice(split).trim().replace(/\s+/g, ' ')}` }
}

export function inspectWithPs(pid: number, base: NodeJS.ProcessEnv = process.env): Inspected | undefined {
  const r = Bun.spawnSync(['ps', '-o', 'stat=,lstart=', '-p', String(pid)], { stdout: 'pipe', stderr: 'ignore', env: { ...base, ...PS_ENV } })
  return r.exitCode === 0 ? parsePs(r.stdout.toString()) : undefined
}

function inspectWithProc(pid: number): Inspected | undefined {
  try {
    return parseProcStat(readFileSync(`/proc/${String(pid)}/stat`, 'utf8'))
  } catch {
    return undefined
  }
}

function inspect(pid: number): Inspected | undefined {
  return HAS_PROC ? inspectWithProc(pid) : inspectWithPs(pid)
}

function knownStart(start: string): boolean {
  return start.startsWith(TICKS_PREFIX) || start.startsWith(PS_PREFIX)
}

export function processStart(pid: number): string | undefined {
  return inspect(pid)?.start
}

export function processAlive(pid: number, start?: string): boolean {
  try {
    process.kill(pid, 0)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  const found = inspect(pid)
  if (found === undefined) return true
  if (found.zombie) return false
  return start === undefined || !knownStart(start) || found.start === start
}
