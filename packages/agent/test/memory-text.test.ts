import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  GEMINI_TEXT,
  GITIGNORE_TEXT,
  RULES_FILE,
  RULES_REFERENCE,
  rulesText,
  commitMessage,
  conflictNote,
  ensureRulesReference,
  hasSecret,
  seedFiles,
} from '../src/index'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

describe('memory texts', () => {
  test('the shared instructions demand reading the memory first and reporting whether it was read', () => {
    expect(GEMINI_TEXT).toContain('## Before your first reply in every conversation (mandatory)')
    expect(GEMINI_TEXT).toContain('`Memory: read`')
    expect(GEMINI_TEXT).toContain('`Memory: NOT read (<reason>)`')
  })

  test('the shipped texts carry no personal names or addresses', () => {
    for (const text of [GEMINI_TEXT, rulesText(false), rulesText(true), GITIGNORE_TEXT]) expect(text).not.toMatch(/github\.com|\/Users\/|memory\.git/i)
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
    const written = seedFiles(dir, { gitignore: true, rules: true, jobs: false })
    expect(written.sort()).toEqual(['.gitignore', RULES_FILE])
    expect(readFileSync(join(dir, 'GEMINI.md'), 'utf8')).toBe('own')
    expect(seedFiles(dir, { gitignore: true, rules: true, jobs: false })).toEqual([])
  })

  test('the rules text has the long running work section only when jobs are on', () => {
    expect(rulesText(true)).toContain('# Long running work')
    expect(rulesText(true)).toContain('If you have the `start_job` tool')
    expect(rulesText(true)).toContain('`watch_job` is only for a job that already runs')
    for (const prefix of ['"DONE "', '"FAIL "', '"NOW "']) expect(rulesText(true)).toContain(prefix)
    expect(rulesText(false)).not.toContain('watch_job')
    expect(rulesText(false)).not.toContain('start_job')
    expect(rulesText(true).startsWith(rulesText(false))).toBe(true)
  })

  test('seeding rewrites the owned rules file when jobs change and leaves the other files alone', () => {
    const dir = shortDir()
    writeFileSync(join(dir, 'GEMINI.md'), 'own')
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: true })).toEqual([RULES_FILE])
    expect(readFileSync(join(dir, RULES_FILE), 'utf8')).toBe(rulesText(true))
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: true })).toEqual([])
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: false })).toEqual([RULES_FILE])
    expect(readFileSync(join(dir, RULES_FILE), 'utf8')).toBe(rulesText(false))
    expect(readFileSync(join(dir, 'GEMINI.md'), 'utf8')).toBe('own')
  })

  test('seeding leaves a rules file the user edited and upgrades one that still holds a Scherff text', () => {
    const dir = shortDir()
    const file = join(dir, RULES_FILE)
    writeFileSync(join(dir, 'GEMINI.md'), 'own')
    writeFileSync(file, `${rulesText(false)}\nMy own rule.\n`)
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: true })).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe(`${rulesText(false)}\nMy own rule.\n`)
    writeFileSync(file, 'something else\n')
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: false })).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe('something else\n')
  })

  test('seeding switches between the known Scherff texts and tolerates a missing trailing newline', () => {
    const dir = shortDir()
    const file = join(dir, RULES_FILE)
    writeFileSync(join(dir, 'GEMINI.md'), 'own')
    writeFileSync(file, rulesText(false).trimEnd())
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: true })).toEqual([RULES_FILE])
    expect(readFileSync(file, 'utf8')).toBe(rulesText(true))
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: false })).toEqual([RULES_FILE])
    expect(readFileSync(file, 'utf8')).toBe(rulesText(false))
    writeFileSync(file, rulesText(true).trimEnd())
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: true })).toEqual([])
  })

  test('seeding upgrades a rules file that still holds the long running work text of an earlier version', () => {
    const dir = shortDir()
    const file = join(dir, RULES_FILE)
    const earlier = [
      '# Long running work',
      '',
      'Whenever you start work that runs longer than a few minutes and writes progress (training, batch processing, long builds or test suites, downloads, migrations), run it in the background with its output going to a log file. If you have the `watch_job` tool, call it with a clear name, the log path, the pid, the total if you know it, and patterns for the done, fail, diff and current lines that match what the program prints.',
      '',
      '- Do not poll the log yourself to report progress; the job card and its notifications do that for the owner.',
      '- When the job ends, check the result and report it.',
      '- If you have the `stop_watching_job` tool, call it when you abandon the job.',
      '- If you have the `list_jobs` tool, call it after a handoff to see the jobs the previous session started.',
    ].join('\n')
    writeFileSync(join(dir, 'GEMINI.md'), 'own')
    writeFileSync(file, `${rulesText(false)}\n${earlier}\n`)
    expect(seedFiles(dir, { gitignore: false, rules: true, jobs: true })).toEqual([RULES_FILE])
    expect(readFileSync(file, 'utf8')).toBe(rulesText(true))
  })

  test('seeding creates the folder and only the asked files', () => {
    const dir = join(shortDir(), 'new')
    expect(seedFiles(dir, { gitignore: false, rules: false, jobs: false })).toEqual(['GEMINI.md'])
    expect(existsSync(join(dir, '.gitignore'))).toBe(false)
    mkdirSync(dir, { recursive: true })
  })
})
