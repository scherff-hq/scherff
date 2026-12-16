import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentsSkillsDir, linkSkills } from '../src/index'
import { syncMirror } from '../src/accounts/mirror'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

interface Layout {
  home: string
  memory: string
  shown: string
}

function layout(): Layout {
  const home = shortDir()
  const memory = join(home, '.claude')
  mkdirSync(memory, { recursive: true })
  return { home, memory, shown: agentsSkillsDir(home) }
}

function skill(l: Layout, name: string, text = 'skill\n'): void {
  mkdirSync(join(l.memory, 'skills', name), { recursive: true })
  writeFileSync(join(l.memory, 'skills', name, 'SKILL.md'), text)
}

describe('skills link', () => {
  test('every skill is linked under the shared agents folder and nothing is reported', () => {
    const l = layout()
    skill(l, 'alpha')
    skill(l, 'beta')
    expect(linkSkills(l.home, l.memory)).toEqual([])
    expect(readlinkSync(join(l.shown, 'alpha'))).toBe(join(l.memory, 'skills', 'alpha'))
    expect(readFileSync(join(l.shown, 'beta', 'SKILL.md'), 'utf8')).toBe('skill\n')
    expect(readdirSync(l.shown).sort()).toEqual(['alpha', 'beta'])
  })

  test('without skills nothing is created', () => {
    const l = layout()
    expect(linkSkills(l.home, l.memory)).toEqual([])
    expect(existsSync(join(l.home, '.agents'))).toBe(false)
  })

  test('a second run changes nothing', () => {
    const l = layout()
    skill(l, 'alpha')
    linkSkills(l.home, l.memory)
    const before = lstatSync(join(l.shown, 'alpha')).mtimeMs
    expect(linkSkills(l.home, l.memory)).toEqual([])
    expect(lstatSync(join(l.shown, 'alpha')).mtimeMs).toBe(before)
  })

  test('a link is removed when its skill is gone and other links stay', () => {
    const l = layout()
    skill(l, 'alpha')
    skill(l, 'beta')
    linkSkills(l.home, l.memory)
    rmSync(join(l.memory, 'skills', 'alpha'), { recursive: true })
    expect(linkSkills(l.home, l.memory)).toEqual([])
    expect(readdirSync(l.shown)).toEqual(['beta'])
  })

  test('a real folder of the same name is reported with its size and left untouched', () => {
    const l = layout()
    skill(l, 'alpha')
    mkdirSync(join(l.shown, 'alpha', 'inner'), { recursive: true })
    writeFileSync(join(l.shown, 'alpha', 'a.md'), 'abc')
    writeFileSync(join(l.shown, 'alpha', 'inner', 'b.md'), 'defg')
    expect(linkSkills(l.home, l.memory)).toEqual([{ provider: 'agents', accountId: 'default', entry: 'alpha', kind: 'dir', files: 2, bytes: 7 }])
    expect(lstatSync(join(l.shown, 'alpha')).isDirectory()).toBe(true)
    expect(readFileSync(join(l.shown, 'alpha', 'a.md'), 'utf8')).toBe('abc')
  })

  test('a link pointing elsewhere is reported and kept, even when it dangles', () => {
    const l = layout()
    skill(l, 'alpha')
    mkdirSync(l.shown, { recursive: true })
    symlinkSync(join(l.home, 'gone'), join(l.shown, 'alpha'))
    symlinkSync(join(l.home, 'gone'), join(l.shown, 'mine'))
    expect(linkSkills(l.home, l.memory)).toEqual([
      { provider: 'agents', accountId: 'default', entry: 'alpha', kind: 'link', files: 0, bytes: 0, target: join(l.home, 'gone') },
    ])
    expect(readlinkSync(join(l.shown, 'alpha'))).toBe(join(l.home, 'gone'))
    expect(readlinkSync(join(l.shown, 'mine'))).toBe(join(l.home, 'gone'))
  })

  test('files in the agents folder that are not skills of ours are never touched', () => {
    const l = layout()
    skill(l, 'alpha')
    mkdirSync(join(l.shown, 'own'), { recursive: true })
    writeFileSync(join(l.shown, 'own', 'SKILL.md'), 'mine\n')
    writeFileSync(join(l.shown, 'note.txt'), 'note\n')
    expect(linkSkills(l.home, l.memory)).toEqual([])
    expect(readFileSync(join(l.shown, 'own', 'SKILL.md'), 'utf8')).toBe('mine\n')
    expect(readFileSync(join(l.shown, 'note.txt'), 'utf8')).toBe('note\n')
  })

  test('a Gemini account home sees the linked skills through its mirror of the agents folder', () => {
    const l = layout()
    skill(l, 'alpha', 'shared\n')
    linkSkills(l.home, l.memory)
    const account = join(l.home, 'accounts', 'g1')
    mkdirSync(account, { recursive: true })
    syncMirror(l.home, account, { private: ['.gemini'], shared: [] })
    expect(readFileSync(join(account, '.agents', 'skills', 'alpha', 'SKILL.md'), 'utf8')).toBe('shared\n')
  })
})
