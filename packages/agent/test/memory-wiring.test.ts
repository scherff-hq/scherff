import { afterAll, describe, expect, test } from 'bun:test'
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AgentFailure, SHARED_ENTRIES, moveAndLink, wireClaudeAccount, wireCodex, wireGemini } from '../src/index'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

interface Layout {
  root: string
  memory: string
  account: string
  home: string
}

function layout(): Layout {
  const root = shortDir()
  const memory = join(root, 'claude')
  const account = join(root, 'accounts', 'a1')
  const home = join(root, 'home')
  mkdirSync(memory, { recursive: true })
  mkdirSync(account, { recursive: true })
  mkdirSync(home, { recursive: true })
  return { root, memory, account, home }
}

function snapshot(dir: string, rel = ''): string[] {
  const out: string[] = []
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const path = join(rel, name)
    const stat = lstatSync(join(dir, path))
    if (stat.isDirectory()) out.push(`d ${path}`, ...snapshot(dir, path))
    else out.push(`f ${path} ${readFileSync(join(dir, path), 'utf8')}`)
  }
  return out
}

describe('account wiring', () => {
  test('a fresh account gets every link and reports nothing', () => {
    const l = layout()
    expect(wireClaudeAccount('a1', l.account, l.memory)).toEqual([])
    expect(SHARED_ENTRIES.length).toBe(7)
    for (const name of SHARED_ENTRIES) expect(readlinkSync(join(l.account, name))).toBe(join(l.memory, name))
  })

  test('the owner layout with every link already right is left exactly as it is', () => {
    const l = layout()
    for (const name of SHARED_ENTRIES) symlinkSync(join(l.memory, name), join(l.account, name))
    const before = SHARED_ENTRIES.map((n) => [lstatSync(join(l.account, n)).mtimeMs, readlinkSync(join(l.account, n))])
    expect(wireClaudeAccount('a1', l.account, l.memory)).toEqual([])
    const after = SHARED_ENTRIES.map((n) => [lstatSync(join(l.account, n)).mtimeMs, readlinkSync(join(l.account, n))])
    expect(after).toEqual(before)
  })

  test('a real skills folder is reported with its file count and size and is not touched', () => {
    const l = layout()
    mkdirSync(join(l.account, 'skills', 'inner'), { recursive: true })
    writeFileSync(join(l.account, 'skills', 'a.md'), 'abc')
    writeFileSync(join(l.account, 'skills', 'inner', 'b.md'), 'defg')
    const blockers = wireClaudeAccount('a1', l.account, l.memory)
    expect(blockers).toEqual([{ provider: 'claude', accountId: 'a1', entry: 'skills', kind: 'dir', files: 2, bytes: 7 }])
    expect(lstatSync(join(l.account, 'skills')).isDirectory()).toBe(true)
    expect(readFileSync(join(l.account, 'skills', 'a.md'), 'utf8')).toBe('abc')
    expect(lstatSync(join(l.account, 'agents')).isSymbolicLink()).toBe(true)
  })

  test('a real file is reported as a file', () => {
    const l = layout()
    writeFileSync(join(l.account, 'CLAUDE.md'), 'mine')
    expect(wireClaudeAccount('a1', l.account, l.memory)).toEqual([
      { provider: 'claude', accountId: 'a1', entry: 'CLAUDE.md', kind: 'file', files: 1, bytes: 4 },
    ])
    expect(readFileSync(join(l.account, 'CLAUDE.md'), 'utf8')).toBe('mine')
  })

  test('a link pointing elsewhere is reported with its target', () => {
    const l = layout()
    const elsewhere = join(l.root, 'elsewhere')
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, join(l.account, 'commands'))
    const blockers = wireClaudeAccount('a1', l.account, l.memory)
    expect(blockers).toEqual([{ provider: 'claude', accountId: 'a1', entry: 'commands', kind: 'link', files: 0, bytes: 0, target: elsewhere }])
    expect(readlinkSync(join(l.account, 'commands'))).toBe(elsewhere)
  })

  test('an existing GEMINI.md in the home is reported and left alone; a missing one becomes a link', () => {
    const l = layout()
    expect(wireGemini(l.home, l.memory)).toEqual([])
    expect(readlinkSync(join(l.home, '.gemini', 'GEMINI.md'))).toBe(join(l.memory, 'GEMINI.md'))
    const other = layout()
    mkdirSync(join(other.home, '.gemini'))
    writeFileSync(join(other.home, '.gemini', 'GEMINI.md'), 'own text')
    expect(wireGemini(other.home, other.memory)).toEqual([{ provider: 'gemini', accountId: 'default', entry: 'GEMINI.md', kind: 'file', files: 1, bytes: 8 }])
    expect(readFileSync(join(other.home, '.gemini', 'GEMINI.md'), 'utf8')).toBe('own text')
  })

  test('the Codex instructions become a link to the shared ones; an existing file is reported and left alone', () => {
    const l = layout()
    expect(wireCodex(l.home, l.memory)).toEqual([])
    expect(readlinkSync(join(l.home, '.codex', 'AGENTS.md'))).toBe(join(l.memory, 'GEMINI.md'))
    const other = layout()
    mkdirSync(join(other.home, '.codex'))
    writeFileSync(join(other.home, '.codex', 'AGENTS.md'), 'own text')
    expect(wireCodex(other.home, other.memory)).toEqual([{ provider: 'codex', accountId: 'default', entry: 'AGENTS.md', kind: 'file', files: 1, bytes: 8 }])
    expect(readFileSync(join(other.home, '.codex', 'AGENTS.md'), 'utf8')).toBe('own text')
  })
})

describe('move and link', () => {
  const NOW = new Date('2026-12-14T10:20:30Z')

  test('move and link copies new files, keeps the original as a backup and links', () => {
    const l = layout()
    const entry = join(l.account, 'skills')
    const target = join(l.memory, 'skills')
    mkdirSync(join(entry, 'sub'), { recursive: true })
    mkdirSync(target, { recursive: true })
    writeFileSync(join(entry, 'a.md'), 'same')
    writeFileSync(join(entry, 'b.md'), 'new')
    writeFileSync(join(entry, 'sub', 'c.md'), 'deep')
    writeFileSync(join(target, 'a.md'), 'same')
    const backup = moveAndLink(entry, target, NOW)
    expect(backup).toBe(`${entry}.scherff-backup-20261214`)
    expect(readFileSync(join(target, 'b.md'), 'utf8')).toBe('new')
    expect(readFileSync(join(target, 'sub', 'c.md'), 'utf8')).toBe('deep')
    expect(readFileSync(join(target, 'a.md'), 'utf8')).toBe('same')
    expect(readFileSync(join(backup, 'b.md'), 'utf8')).toBe('new')
    expect(readlinkSync(entry)).toBe(target)
  })

  test('a second backup the same day gets a time suffix', () => {
    const l = layout()
    const entry = join(l.account, 'CLAUDE.md')
    const target = join(l.memory, 'CLAUDE.md')
    writeFileSync(`${entry}.scherff-backup-20261214`, 'older')
    writeFileSync(entry, 'text')
    const backup = moveAndLink(entry, target, NOW)
    expect(backup).toBe(`${entry}.scherff-backup-20261214-102030`)
    expect(readFileSync(target, 'utf8')).toBe('text')
    expect(readFileSync(`${entry}.scherff-backup-20261214`, 'utf8')).toBe('older')
    expect(statSync(entry).isFile()).toBe(true)
  })

  test('copied files keep their modes', () => {
    const l = layout()
    const entry = join(l.account, 'commands')
    mkdirSync(entry)
    writeFileSync(join(entry, 'run.sh'), '#!/bin/sh', { mode: 0o755 })
    const target = join(l.memory, 'commands')
    moveAndLink(entry, target, NOW)
    expect(statSync(join(target, 'run.sh')).mode & 0o777).toBe(0o755)
  })

  test('move and link stops before any change when a file differs on both sides', () => {
    const l = layout()
    const entry = join(l.account, 'skills')
    const target = join(l.memory, 'skills')
    mkdirSync(entry, { recursive: true })
    mkdirSync(target, { recursive: true })
    writeFileSync(join(entry, 'x.md'), 'mine')
    writeFileSync(join(entry, 'only.md'), 'only here')
    writeFileSync(join(target, 'x.md'), 'theirs')
    const before = [snapshot(entry), snapshot(target)]
    let failure: unknown
    try {
      moveAndLink(entry, target, NOW)
    } catch (e) {
      failure = e
    }
    expect(failure).toBeInstanceOf(AgentFailure)
    expect((failure as AgentFailure).code).toBe('memory_move_conflict')
    expect((failure as AgentFailure).params).toEqual({ paths: 'x.md' })
    expect([snapshot(entry), snapshot(target)]).toEqual(before)
    expect(lstatSync(entry).isDirectory()).toBe(true)
    expect(readdirSync(l.account)).toEqual(['skills'])
  })
})
