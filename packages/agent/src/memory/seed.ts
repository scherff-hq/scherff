import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { GEMINI_FILE, GEMINI_TEXT, GITIGNORE_TEXT, RULES_FILE, RULES_REFERENCE, rulesText } from './memory-text'

export interface SeedOptions {
  gitignore: boolean
  rules: boolean
  jobs: boolean
}

function writeAbsent(dir: string, name: string, text: string, written: string[]): void {
  const target = join(dir, name)
  if (existsSync(target)) return
  writeFileSync(target, text, { flag: 'wx' })
  written.push(name)
}

function writeOwned(dir: string, name: string, text: string, known: string[], written: string[]): void {
  const target = join(dir, name)
  if (existsSync(target)) {
    const current = readFileSync(target, 'utf8').trimEnd()
    if (current === text.trimEnd() || !known.some((candidate) => candidate.trimEnd() === current)) return
  }
  writeFileSync(target, text)
  written.push(name)
}

export function seedFiles(dir: string, options: SeedOptions): string[] {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const written: string[] = []
  if (options.gitignore) writeAbsent(dir, '.gitignore', GITIGNORE_TEXT, written)
  writeAbsent(dir, GEMINI_FILE, GEMINI_TEXT, written)
  if (options.rules) writeOwned(dir, RULES_FILE, rulesText(options.jobs), [rulesText(true), rulesText(false)], written)
  return written
}

export function ensureRulesReference(file: string): boolean {
  if (!existsSync(file)) {
    writeFileSync(file, `${RULES_REFERENCE}\n`, { flag: 'wx' })
    return true
  }
  if (readFileSync(file, 'utf8').includes(RULES_FILE)) return false
  appendFileSync(file, `\n${RULES_REFERENCE}\n`)
  return true
}
