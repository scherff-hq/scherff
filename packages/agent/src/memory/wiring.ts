import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  type Stats,
} from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import type { MemoryBlocker } from '@scherff/protocol'
import { SHARED_ENTRIES } from '../accounts/accounts'
import { AgentFailure } from '../util/failure'
import { GEMINI_FILE } from './memory-text'

export const GEMINI_DIR = '.gemini'
export const GEMINI_ACCOUNT_ID = 'default'
export const CODEX_DIR = '.codex'
export const CODEX_FILE = 'AGENTS.md'
export const CODEX_ACCOUNT_ID = 'default'
export const BACKUP_MARK = 'scherff-backup'

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

function measure(path: string): { files: number; bytes: number } {
  const stat = lstatOrNull(path)
  if (!stat) return { files: 0, bytes: 0 }
  if (!stat.isDirectory()) return { files: 1, bytes: stat.size }
  let files = 0
  let bytes = 0
  for (const name of readdirSync(path)) {
    const inner = measure(join(path, name))
    files += inner.files
    bytes += inner.bytes
  }
  return { files, bytes }
}

function linkPointsTo(entry: string, target: string): boolean {
  return resolve(dirname(entry), readlinkSync(entry)) === resolve(target)
}

export function wireEntry<P extends string>(
  provider: P,
  accountId: string,
  name: string,
  entry: string,
  target: string,
): (Omit<MemoryBlocker, 'provider'> & { provider: P }) | null {
  const stat = lstatOrNull(entry)
  if (!stat) {
    mkdirSync(dirname(entry), { recursive: true })
    symlinkSync(target, entry)
    return null
  }
  if (stat.isSymbolicLink()) {
    if (linkPointsTo(entry, target)) return null
    return { provider, accountId, entry: name, kind: 'link', files: 0, bytes: 0, target: readlinkSync(entry) }
  }
  const { files, bytes } = measure(entry)
  return { provider, accountId, entry: name, kind: stat.isDirectory() ? 'dir' : 'file', files, bytes }
}

export function wireClaudeAccount(accountId: string, accountDir: string, memoryDir: string): MemoryBlocker[] {
  const blockers: MemoryBlocker[] = []
  for (const name of SHARED_ENTRIES) {
    const blocker = wireEntry('claude', accountId, name, join(accountDir, name), join(memoryDir, name))
    if (blocker) blockers.push(blocker)
  }
  return blockers
}

export function wireGemini(userHome: string, memoryDir: string): MemoryBlocker[] {
  const blocker = wireEntry('gemini', GEMINI_ACCOUNT_ID, GEMINI_FILE, join(userHome, GEMINI_DIR, GEMINI_FILE), join(memoryDir, GEMINI_FILE))
  return blocker ? [blocker] : []
}

export function wireCodex(userHome: string, memoryDir: string): MemoryBlocker[] {
  const blocker = wireEntry('codex', CODEX_ACCOUNT_ID, CODEX_FILE, join(userHome, CODEX_DIR, CODEX_FILE), join(memoryDir, GEMINI_FILE))
  return blocker ? [blocker] : []
}

function stamp(now: Date, withTime: boolean): string {
  const iso = now.toISOString()
  const day = iso.slice(0, 10).replaceAll('-', '')
  return withTime ? `${day}-${iso.slice(11, 19).replaceAll(':', '')}` : day
}

function backupPath(entryPath: string, now: Date): string {
  const plain = `${entryPath}.${BACKUP_MARK}-${stamp(now, false)}`
  if (!lstatOrNull(plain)) return plain
  const timed = `${entryPath}.${BACKUP_MARK}-${stamp(now, true)}`
  if (!lstatOrNull(timed)) return timed
  let n = 1
  while (lstatOrNull(`${timed}-${String(n)}`)) n += 1
  return `${timed}-${String(n)}`
}

function sameBytes(a: string, b: string): boolean {
  return readFileSync(a).equals(readFileSync(b))
}

function collectConflicts(source: string, target: string, rel: string, out: string[]): void {
  const from = lstatOrNull(source)
  const to = lstatOrNull(target)
  if (!from || !to) return
  if (from.isDirectory() && to.isDirectory()) {
    for (const name of readdirSync(source).sort()) collectConflicts(join(source, name), join(target, name), join(rel, name), out)
    return
  }
  if (from.isDirectory() || to.isDirectory()) {
    out.push(rel)
    return
  }
  if (from.isSymbolicLink() || to.isSymbolicLink()) {
    const same = from.isSymbolicLink() && to.isSymbolicLink() && readlinkSync(source) === readlinkSync(target)
    if (!same) out.push(rel)
    return
  }
  if (!sameBytes(source, target)) out.push(rel)
}

function copyMissing(source: string, target: string): void {
  const from = lstatSync(source)
  if (from.isDirectory()) {
    if (!existsSync(target)) mkdirSync(target, { recursive: true, mode: from.mode & 0o7777 })
    for (const name of readdirSync(source)) copyMissing(join(source, name), join(target, name))
    return
  }
  if (lstatOrNull(target)) return
  mkdirSync(dirname(target), { recursive: true })
  if (from.isSymbolicLink()) symlinkSync(readlinkSync(source), target)
  else copyFileSync(source, target, constants.COPYFILE_EXCL)
}

export function moveAndLink(entryPath: string, target: string, now: Date): string {
  const conflicts: string[] = []
  collectConflicts(entryPath, target, basename(entryPath), conflicts)
  if (conflicts.length > 0) {
    throw new AgentFailure('memory_move_conflict', { paths: conflicts.map((p) => relative(basename(entryPath), p) || p).join(', ') })
  }
  copyMissing(entryPath, target)
  const backup = backupPath(entryPath, now)
  renameSync(entryPath, backup)
  symlinkSync(target, entryPath)
  return backup
}
