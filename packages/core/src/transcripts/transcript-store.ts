import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { MACHINE_ID, OMITTED_TYPE } from '@scherff/protocol'
import type { Clock } from '../util/clock'

export const TRANSCRIPT_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
export const DAY_MS = 24 * 60 * 60 * 1000
export const DEFAULT_TRANSCRIPT_DAYS = 60
export const MAX_SESSION_BYTES = 200 * 1024 * 1024
export const MAX_MACHINE_BYTES = 5 * 1024 * 1024 * 1024

const OMITTED_PREFIX = `{"type":"${OMITTED_TYPE}","bytes":`
const PLACEHOLDER_MAX = 64

export type AppendOutcome =
  { status: 'appended' | 'skipped'; offset: number } | { status: 'resend'; offset: number } | { status: 'full' } | { status: 'invalid' }

interface Position {
  source: number
  stored: number
}

export function sourceBytes(line: string): number {
  if (line.length < PLACEHOLDER_MAX && line.startsWith(OMITTED_PREFIX)) {
    const parsed = placeholderBytes(line)
    if (parsed !== undefined) return parsed + 1
  }
  return Buffer.byteLength(line, 'utf8') + 1
}

function placeholderBytes(line: string): number | undefined {
  try {
    const obj = JSON.parse(line) as { type?: unknown; bytes?: unknown }
    if (obj.type !== OMITTED_TYPE || Object.keys(obj).length !== 2) return undefined
    return typeof obj.bytes === 'number' && Number.isSafeInteger(obj.bytes) && obj.bytes >= 0 ? obj.bytes : undefined
  } catch {
    return undefined
  }
}

export function validTranscriptKey(machineId: string, sessionId: string): boolean {
  return MACHINE_ID.test(machineId) && machineId.length <= 128 && TRANSCRIPT_SESSION_ID.test(sessionId)
}

export interface TranscriptStoreOptions {
  clock: Clock
  retentionDays?: number | null
  maxSessionBytes?: number
  maxMachineBytes?: number
}

function sidecar(file: string): string {
  return file.replace(/\.jsonl$/, '.offset')
}

function attempt<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}

function removeFile(file: string): boolean {
  try {
    unlinkSync(file)
    return true
  } catch {
    return false
  }
}

function removeDir(dir: string): boolean {
  try {
    rmdirSync(dir)
    return true
  } catch {
    return false
  }
}

function validPosition(raw: Partial<Position>): raw is Position {
  return Number.isSafeInteger(raw.source) && Number.isSafeInteger(raw.stored) && (raw.source ?? -1) >= 0 && (raw.stored ?? -1) >= 0
}

export class TranscriptStore {
  private readonly positions = new Map<string, Position>()
  private readonly usage = new Map<string, number>()

  constructor(
    readonly dir: string,
    private readonly options: TranscriptStoreOptions,
  ) {}

  get retentionMs(): number | undefined {
    const days = this.options.retentionDays === undefined ? DEFAULT_TRANSCRIPT_DAYS : this.options.retentionDays
    return days === null ? undefined : days * DAY_MS
  }

  path(machineId: string, sessionId: string): string | undefined {
    if (!validTranscriptKey(machineId, sessionId)) return undefined
    return join(this.dir, machineId, `${sessionId}.jsonl`)
  }

  has(machineId: string, sessionId: string): boolean {
    const file = this.path(machineId, sessionId)
    return file !== undefined && existsSync(file)
  }

  offset(machineId: string, sessionId: string): number | undefined {
    const file = this.path(machineId, sessionId)
    return file === undefined ? undefined : this.position(file).source
  }

  read(machineId: string, sessionId: string): string | undefined {
    const file = this.path(machineId, sessionId)
    return file === undefined || !existsSync(file) ? undefined : readFileSync(file, 'utf8')
  }

  async readAsync(machineId: string, sessionId: string): Promise<string | undefined> {
    const file = this.path(machineId, sessionId)
    if (file === undefined) return undefined
    const source = Bun.file(file)
    return (await source.exists()) ? source.text() : undefined
  }

  append(machineId: string, sessionId: string, offset: number, lines: string[], reset = false): AppendOutcome {
    const file = this.path(machineId, sessionId)
    if (file === undefined) return { status: 'invalid' }
    mkdirSync(join(this.dir, machineId), { recursive: true, mode: 0o700 })
    let pos = this.position(file)
    if (reset && (pos.source > 0 || pos.stored > 0)) pos = this.archive(file)
    if (offset > pos.source) return { status: 'resend', offset: pos.source }
    let cursor = offset
    let index = 0
    while (index < lines.length && cursor < pos.source) {
      cursor += sourceBytes(lines[index] ?? '')
      index++
    }
    if (cursor > pos.source) {
      this.archive(file)
      return { status: 'resend', offset: 0 }
    }
    if (index === lines.length) return { status: 'skipped', offset: pos.source }
    return this.write(machineId, file, pos, cursor, lines.slice(index))
  }

  sweep(): number {
    const { retentionMs } = this
    if (retentionMs === undefined) return 0
    const cutoff = this.options.clock.now() - retentionMs
    this.usage.clear()
    let removed = 0
    for (const machine of attempt(() => readdirSync(this.dir)) ?? []) removed += this.sweepMachine(join(this.dir, machine), cutoff)
    return removed
  }

  private sweepMachine(sub: string, cutoff: number): number {
    const names = attempt(() => (statSync(sub).isDirectory() ? readdirSync(sub) : undefined))
    if (names === undefined) return 0
    let removed = 0
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue
      const file = join(sub, name)
      if (attempt(() => statSync(file).mtimeMs >= cutoff) !== false) continue
      if (!removeFile(file)) continue
      removed++
      this.positions.delete(file)
      removeFile(sidecar(file))
    }
    for (const name of names) {
      if (!name.endsWith('.offset') && !name.endsWith('.offset.tmp')) continue
      const file = join(sub, name)
      if (existsSync(file.replace(/\.offset(\.tmp)?$/, '.jsonl'))) continue
      if (attempt(() => statSync(file).mtimeMs < cutoff) === true) removeFile(file)
    }
    if (attempt(() => readdirSync(sub).length) === 0) removeDir(sub)
    return removed
  }

  private write(machineId: string, file: string, pos: Position, cursor: number, fresh: string[]): AppendOutcome {
    const data = `${fresh.join('\n')}\n`
    const bytes = Buffer.byteLength(data, 'utf8')
    const used = this.machineBytes(machineId)
    const sessionCap = this.options.maxSessionBytes ?? MAX_SESSION_BYTES
    const machineCap = this.options.maxMachineBytes ?? MAX_MACHINE_BYTES
    if (pos.stored + this.archivedBytes(machineId, file) + bytes > sessionCap || used + bytes > machineCap) return { status: 'full' }
    appendFileSync(file, data, { mode: 0o600 })
    this.usage.set(machineId, used + bytes)
    const next: Position = { source: fresh.reduce((sum, line) => sum + sourceBytes(line), cursor), stored: pos.stored + bytes }
    this.save(file, next)
    return { status: 'appended', offset: next.source }
  }

  private position(file: string): Position {
    const cached = this.positions.get(file)
    if (cached) return cached
    const raw = attempt(() => JSON.parse(readFileSync(sidecar(file), 'utf8')) as Partial<Position>)
    let pos: Position = raw !== undefined && validPosition(raw) ? { source: raw.source, stored: raw.stored } : { source: 0, stored: 0 }
    const size = attempt(() => statSync(file).size) ?? 0
    if (size < pos.stored) pos = { source: 0, stored: 0 }
    if (size > pos.stored) {
      truncateSync(file, pos.stored)
      this.usage.clear()
    }
    this.positions.set(file, pos)
    return pos
  }

  private save(file: string, pos: Position): void {
    const tmp = `${sidecar(file)}.tmp`
    writeFileSync(tmp, JSON.stringify(pos), { mode: 0o600 })
    renameSync(tmp, sidecar(file))
    this.positions.set(file, pos)
  }

  private archive(file: string): Position {
    if (existsSync(file)) {
      const base = file.replace(/\.jsonl$/, `.${String(this.options.clock.now())}`)
      let target = `${base}.jsonl`
      for (let n = 1; existsSync(target); n++) target = `${base}-${String(n)}.jsonl`
      renameSync(file, target)
    }
    const pos = { source: 0, stored: 0 }
    this.save(file, pos)
    return pos
  }

  private archivedBytes(machineId: string, file: string): number {
    const prefix = `${basename(file, '.jsonl')}.`
    const sub = join(this.dir, machineId)
    let total = 0
    for (const name of attempt(() => readdirSync(sub)) ?? []) {
      if (name.startsWith(prefix) && name.endsWith('.jsonl')) total += attempt(() => statSync(join(sub, name)).size) ?? 0
    }
    return total
  }

  private machineBytes(machineId: string): number {
    const cached = this.usage.get(machineId)
    if (cached !== undefined) return cached
    const sub = join(this.dir, machineId)
    let total = 0
    for (const name of attempt(() => readdirSync(sub)) ?? []) {
      if (name.endsWith('.jsonl')) total += attempt(() => statSync(join(sub, name)).size) ?? 0
    }
    this.usage.set(machineId, total)
    return total
  }
}
