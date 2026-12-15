import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  GEMINI_TEXT,
  GITIGNORE_TEXT,
  RULES_FILE,
  RULES_REFERENCE,
  RULES_TEXT,
  commitMessage,
  conflictNote,
  ensureRulesReference,
  hasSecret,
  seedFiles,
} from '../src/index'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

describe('memory texts', () => {
  test('the shipped texts carry no personal names or addresses', () => {
    for (const text of [GEMINI_TEXT, RULES_TEXT, GITIGNORE_TEXT]) expect(text).not.toMatch(/github\.com|\/Users\/|memory\.git/i)
  })

  test('the conflict note is the fixed sentence plus the files', () => {
    expect(conflictNote(['projects/-a/memory/x.md'])).toBe(
      '~/.claude has unsynced memory changes that conflict with the shared copy: run git pull --rebase in ~/.claude, resolve by editing the files, commit and push. If git says it does not know who you are, set user.name and user.email in ~/.claude first. The shared version of a file is `git show @{upstream}:<file>`; merge both so that no line of either side is lost. Files: projects/-a/memory/x.md.',
    )
    expect(conflictNote([])).not.toContain('Files:')
  })

  test('commit messages are plain sentences', () => {
    expect(commitMessage('sync', 'mac')).toBe('Update the shared memory from mac')
    expect(commitMessage('join', 'mac')).toBe('Keep the memory of mac before joining the shared copy')
    expect(commitMessage('seed', 'mac')).toBe('Start the shared memory')
    expect(commitMessage('widen', 'mac')).toBe('Share skills, agents, commands and the Gemini instructions too')
  })

  test('secrets are found and plain memory text is not', () => {
    expect(hasSecret('key AKIAABCDEFGHIJKLMNOP here')).toBe(true)
    expect(hasSecret('-----BEGIN OPENSSH PRIVATE KEY-----')).toBe(true)
    expect(hasSecret(`token ghp_${'a'.repeat(36)}`)).toBe(true)
    expect(hasSecret('The token budget is 200000 and the api key lives in the vault.')).toBe(false)
  })

  test('the rules reference is added once and the rest of the file is untouched', () => {
    const file = join(shortDir(), 'CLAUDE.md')
    writeFileSync(file, 'mine\n')
    expect(ensureRulesReference(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe(`mine\n\n${RULES_REFERENCE}\n`)
    expect(ensureRulesReference(file)).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe(`mine\n\n${RULES_REFERENCE}\n`)
  })

  test('the rules reference creates a missing file', () => {
    const file = join(shortDir(), 'CLAUDE.md')
    expect(ensureRulesReference(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe(`${RULES_REFERENCE}\n`)
    expect(RULES_REFERENCE).toContain(RULES_FILE)
  })

  test('seeding never overwrites an existing file', () => {
    const dir = shortDir()
    writeFileSync(join(dir, 'GEMINI.md'), 'own')
    const written = seedFiles(dir, { gitignore: true, rules: true })
    expect(written.sort()).toEqual(['.gitignore', RULES_FILE])
    expect(readFileSync(join(dir, 'GEMINI.md'), 'utf8')).toBe('own')
    expect(seedFiles(dir, { gitignore: true, rules: true })).toEqual([])
  })

  test('seeding creates the folder and only the asked files', () => {
    const dir = join(shortDir(), 'new')
    expect(seedFiles(dir, { gitignore: false, rules: false })).toEqual(['GEMINI.md'])
    expect(existsSync(join(dir, '.gitignore'))).toBe(false)
    mkdirSync(dir, { recursive: true })
  })
})
