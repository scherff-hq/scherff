import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const MIRROR_SKIP = {
  top: ['Library', '.Trash'],
  library: ['Keychains', 'Preferences'],
  preferences: ['com.apple.security.plist'],
}

interface MirrorLists {
  private: string[]
  shared: string[]
}

interface Plan {
  skip: Set<string>
  real: Set<string>
}

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

const ancestors = (rel: string): string[] => {
  const parts = rel.split('/')
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

const LIBRARY = 'Library'
const PREFERENCES = 'Library/Preferences'

const buildPlan = (lists: MirrorLists): Plan => {
  const skip = new Set<string>([
    ...MIRROR_SKIP.top.filter((name) => name !== LIBRARY),
    ...MIRROR_SKIP.library.filter((name) => `${LIBRARY}/${name}` !== PREFERENCES).map((name) => `${LIBRARY}/${name}`),
    ...MIRROR_SKIP.preferences.map((name) => `${PREFERENCES}/${name}`),
    ...lists.private,
  ])
  const real = new Set<string>([LIBRARY, PREFERENCES, ...lists.private.flatMap(ancestors), ...lists.shared.flatMap(ancestors)])
  return { skip, real }
}

const ensureReal = (accountHome: string, rel: string): string => {
  const dir = rel === '' ? accountHome : join(accountHome, rel)
  let current = accountHome
  for (const part of rel.split('/').filter((name) => name !== '')) {
    current = join(current, part)
    if (isLink(current)) unlinkSync(current)
  }
  mkdirSync(dir, { recursive: true })
  const base = realpathSync(accountHome)
  const resolved = realpathSync(dir)
  if (resolved !== base && !resolved.startsWith(`${base}/`)) throw new Error(`${dir} resolves outside the account home`)
  return dir
}

const pruneDead = (realHome: string, dir: string): void => {
  if (!exists(dir)) return
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (!isLink(path) || existsSync(path)) continue
    if (readlinkSync(path).startsWith(`${realHome}/`)) unlinkSync(path)
  }
}

const mirrorDir = (realHome: string, accountHome: string, rel: string, plan: Plan): void => {
  const realDir = rel === '' ? realHome : join(realHome, rel)
  if (!existsSync(realDir)) return
  const accountDir = ensureReal(accountHome, rel)
  pruneDead(realHome, accountDir)
  for (const name of readdirSync(realDir)) {
    const entry = rel === '' ? name : `${rel}/${name}`
    if (plan.skip.has(entry)) continue
    if (plan.real.has(entry)) {
      mirrorDir(realHome, accountHome, entry, plan)
      continue
    }
    const link = join(accountDir, name)
    if (!exists(link)) symlinkSync(join(realDir, name), link)
  }
}

const FILE_NAME = /\.[^./]+$/

const ensureTarget = (target: string, rel: string): void => {
  if (!exists(target)) mkdirSync(FILE_NAME.test(rel) ? dirname(target) : target, { recursive: true, mode: 0o700 })
}

const linkShared = (realHome: string, accountHome: string, rel: string): void => {
  const target = join(realHome, rel)
  ensureTarget(target, rel)
  const link = join(accountHome, rel)
  const parent = ensureReal(accountHome, dirname(rel) === '.' ? '' : dirname(rel))
  pruneDead(realHome, parent)
  if (!exists(link)) symlinkSync(target, link)
}

export function syncMirror(realHome: string, accountHome: string, lists: MirrorLists): void {
  mirrorDir(realHome, accountHome, '', buildPlan(lists))
  for (const rel of lists.private) ensureReal(accountHome, rel)
  for (const rel of lists.shared) linkShared(realHome, accountHome, rel)
}
