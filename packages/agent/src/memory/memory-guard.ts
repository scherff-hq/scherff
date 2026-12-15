import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GitResult } from '../git/run-git'
import { isSharedPath } from './memory-text'

export type GitStep = (args: string[], timeoutMs?: number) => Promise<GitResult>

const CONFLICT_MARK = 'scherff-memory-conflict'
const BUSY_MARKS: readonly string[] = ['index.lock', 'rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_LOG']

export function splitZ(out: string): string[] {
  return out.split('\0').filter((p) => p !== '')
}

export function foreignOf(paths: readonly string[]): string[] {
  return [...new Set(paths.filter((p) => !isSharedPath(p)))]
}

export async function listZ(run: GitStep, args: string[]): Promise<string[]> {
  const got = await run(args)
  return got.code === 0 ? splitZ(got.out) : []
}

export function treeOf(run: GitStep, ref: string): Promise<string[]> {
  return listZ(run, ['ls-tree', '-r', '--name-only', '-z', ref])
}

export async function foreignStaged(run: GitStep): Promise<string[]> {
  return foreignOf(await listZ(run, ['diff', '--cached', '--name-only', '--no-renames', '-z']))
}

export async function foreignHistory(run: GitStep, range: string): Promise<string[]> {
  return foreignOf(await listZ(run, ['log', '--format=', '--name-only', '--no-renames', '-m', '-z', range]))
}

export async function isBusy(dir: string, run: GitStep): Promise<boolean> {
  const git = join(dir, '.git')
  if (BUSY_MARKS.some((name) => existsSync(join(git, name)))) return true
  const unmerged = await run(['ls-files', '-u', '-z'])
  return unmerged.code !== 0 || unmerged.out !== ''
}

export async function dirtyPaths(run: GitStep): Promise<string[] | undefined> {
  const got = await run(['status', '--porcelain', '-z', '--untracked-files=no', '--no-renames'])
  return got.code === 0 ? splitZ(got.out).map((entry) => entry.slice(3)) : undefined
}

export function pathClashes(dir: string, paths: readonly string[]): string[] {
  const clashes: string[] = []
  for (const path of paths) {
    const parts = path.split('/')
    let clash = false
    for (let i = 1; i <= parts.length && !clash; i++) {
      const stat = lstatSync(join(dir, ...parts.slice(0, i)), { throwIfNoEntry: false })
      if (stat === undefined) break
      clash = i < parts.length ? !stat.isDirectory() : stat.isDirectory()
    }
    if (clash) clashes.push(path)
  }
  return clashes
}

export function readMark(dir: string): string[] | undefined {
  const file = join(dir, '.git', CONFLICT_MARK)
  if (!existsSync(file)) return undefined
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

export function writeMark(dir: string, paths: readonly string[]): void {
  writeFileSync(join(dir, '.git', CONFLICT_MARK), JSON.stringify(paths))
}

export function clearMark(dir: string): void {
  rmSync(join(dir, '.git', CONFLICT_MARK), { force: true })
}
