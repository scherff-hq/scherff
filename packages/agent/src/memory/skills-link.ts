import { existsSync, lstatSync, readdirSync, readlinkSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { SkillBlocker } from '@scherff/protocol'
import { GEMINI_ACCOUNT_ID, wireEntry } from './wiring'

export const AGENTS_DIR = '.agents'
export const SKILLS_DIR = 'skills'

export function agentsSkillsDir(userHome: string): string {
  return join(userHome, AGENTS_DIR, SKILLS_DIR)
}

function skillNames(shared: string): string[] {
  return existsSync(shared) ? readdirSync(shared).filter((name) => !name.startsWith('.')) : []
}

function pruneGone(shared: string, shown: string): void {
  if (!existsSync(shown)) return
  for (const name of readdirSync(shown)) {
    const link = join(shown, name)
    if (!lstatSync(link).isSymbolicLink()) continue
    const target = resolve(shown, readlinkSync(link))
    if (target.startsWith(`${shared}/`) && !existsSync(target)) unlinkSync(link)
  }
}

export function linkSkills(userHome: string, memoryDir: string): SkillBlocker[] {
  const shared = join(memoryDir, SKILLS_DIR)
  const shown = agentsSkillsDir(userHome)
  pruneGone(shared, shown)
  const blockers: SkillBlocker[] = []
  for (const name of skillNames(shared)) {
    const blocker = wireEntry('agents', GEMINI_ACCOUNT_ID, name, join(shown, name), join(shared, name))
    if (blocker) blockers.push(blocker)
  }
  return blockers
}
