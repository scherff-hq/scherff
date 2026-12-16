import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { MIRROR_SKIP, syncMirror } from '../src/accounts/mirror'

let root = ''
let real = ''
let acct = ''
const lists = { private: ['.gemini'], shared: ['.gemini/antigravity-cli/conversations'] }

const put = (home: string, rel: string, body = 'x') => {
  mkdirSync(dirname(join(home, rel)), { recursive: true })
  writeFileSync(join(home, rel), body)
}

const snapshot = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {}
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name)
      if (lstatSync(full).isDirectory()) walk(full)
      else out[full] = readFileSync(full, 'utf8')
    }
  }
  walk(dir)
  return out
}

const tree = (dir: string): string[] => {
  const out: string[] = []
  const walk = (current: string) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name)
      const stat = lstatSync(full)
      if (stat.isSymbolicLink()) out.push(`${full} -> ${readlinkSync(full)}`)
      else if (stat.isDirectory()) {
        out.push(`${full}/`)
        walk(full)
      } else out.push(`${full} = ${readFileSync(full, 'utf8')}`)
    }
  }
  walk(dir)
  return out
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sh-mirror-'))
  real = join(root, 'real')
  acct = join(root, 'acct')
  put(real, '.gitconfig')
  put(real, '.oldrc')
  put(real, '.gemini/settings.json')
  put(real, '.gemini/antigravity-cli/conversations/c1.pb')
  put(real, '.Trash/gone')
  put(real, 'Library/Keychains/login.keychain-db')
  put(real, 'Library/Preferences/com.example.app.plist')
  put(real, 'Library/Preferences/com.apple.security.plist')
  put(real, 'Library/Application Support/Tool/state.json')
  put(real, 'Library/Group Containers/g.one/data')
  put(real, 'My Documents/note.txt')
  mkdirSync(acct, { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('syncMirror', () => {
  test('links the real home except private, Library and Trash', () => {
    syncMirror(real, acct, lists)
    expect(readlinkSync(join(acct, '.gitconfig'))).toBe(join(real, '.gitconfig'))
    expect(lstatSync(join(acct, '.gemini')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(acct, '.gemini/settings.json'))).toBe(false)
    expect(readlinkSync(join(acct, '.gemini/antigravity-cli/conversations'))).toBe(join(real, '.gemini/antigravity-cli/conversations'))
    expect(existsSync(join(acct, '.Trash'))).toBe(false)
    expect(lstatSync(join(acct, 'Library')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(acct, 'Library/Keychains'))).toBe(false)
    expect(lstatSync(join(acct, 'Library/Preferences')).isSymbolicLink()).toBe(false)
    expect(readlinkSync(join(acct, 'Library/Preferences/com.example.app.plist'))).toBe(join(real, 'Library/Preferences/com.example.app.plist'))
    expect(existsSync(join(acct, 'Library/Preferences/com.apple.security.plist'))).toBe(false)
  })

  test('handles names with spaces', () => {
    syncMirror(real, acct, lists)
    expect(readlinkSync(join(acct, 'My Documents'))).toBe(join(real, 'My Documents'))
    expect(readlinkSync(join(acct, 'Library/Application Support'))).toBe(join(real, 'Library/Application Support'))
    expect(readlinkSync(join(acct, 'Library/Group Containers'))).toBe(join(real, 'Library/Group Containers'))
  })

  test('works when the real preferences folder or security plist is missing', () => {
    rmSync(join(real, 'Library/Preferences/com.apple.security.plist'))
    syncMirror(real, acct, lists)
    expect(existsSync(join(acct, 'Library/Preferences/com.apple.security.plist'))).toBe(false)
    rmSync(join(real, 'Library/Preferences'), { recursive: true })
    rmSync(acct, { recursive: true })
    mkdirSync(acct)
    syncMirror(real, acct, lists)
    expect(readlinkSync(join(acct, 'Library/Application Support'))).toBe(join(real, 'Library/Application Support'))
    rmSync(join(real, 'Library'), { recursive: true })
    rmSync(acct, { recursive: true })
    mkdirSync(acct)
    syncMirror(real, acct, lists)
    expect(readlinkSync(join(acct, '.gitconfig'))).toBe(join(real, '.gitconfig'))
  })

  test('adds new entries, drops dead links and never touches real files', () => {
    syncMirror(real, acct, lists)
    writeFileSync(join(real, '.newrc'), 'x')
    rmSync(join(real, '.oldrc'))
    writeFileSync(join(acct, '.ownrc'), 'mine')
    writeFileSync(join(real, '.ownrc'), 'real')
    const realBefore = snapshot(real)
    syncMirror(real, acct, lists)
    expect(readlinkSync(join(acct, '.newrc'))).toBe(join(real, '.newrc'))
    expect(existsSync(join(acct, '.oldrc'))).toBe(false)
    expect(() => lstatSync(join(acct, '.oldrc'))).toThrow()
    expect(readFileSync(join(acct, '.ownrc'), 'utf8')).toBe('mine')
    expect(readFileSync(join(real, '.ownrc'), 'utf8')).toBe('real')
    expect(snapshot(real)).toEqual(realBefore)
  })

  test('keeps private content and a link that points elsewhere', () => {
    syncMirror(real, acct, lists)
    writeFileSync(join(acct, '.gemini/settings.json'), 'own')
    symlinkSync(join(root, 'elsewhere'), join(acct, '.custom'))
    syncMirror(real, acct, lists)
    expect(readFileSync(join(acct, '.gemini/settings.json'), 'utf8')).toBe('own')
    expect(readlinkSync(join(acct, '.custom'))).toBe(join(root, 'elsewhere'))
  })

  test('replaces a stale link to a private folder with a real one and leaves the real home untouched', () => {
    symlinkSync(join(real, '.gemini'), join(acct, '.gemini'))
    symlinkSync(join(real, 'missing'), join(real, '.gemini/antigravity-cli/dead'))
    const before = tree(real)
    syncMirror(real, acct, lists)
    expect(tree(real)).toEqual(before)
    expect(lstatSync(join(acct, '.gemini')).isDirectory()).toBe(true)
    expect(lstatSync(join(acct, '.gemini')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(acct, '.gemini/settings.json'))).toBe(false)
    expect(readlinkSync(join(acct, '.gemini/antigravity-cli/conversations'))).toBe(join(real, '.gemini/antigravity-cli/conversations'))
  })

  test('replaces a stale link above a nested private path and leaves the real home untouched', () => {
    put(real, '.config/other/a.json')
    put(real, '.config/gh/hosts.yml')
    symlinkSync(join(real, '.config'), join(acct, '.config'))
    symlinkSync(join(real, 'missing'), join(real, '.config/dead'))
    const before = tree(real)
    syncMirror(real, acct, { private: ['.config/gh'], shared: [] })
    expect(tree(real)).toEqual(before)
    expect(lstatSync(join(acct, '.config')).isSymbolicLink()).toBe(false)
    expect(lstatSync(join(acct, '.config/gh')).isDirectory()).toBe(true)
    expect(lstatSync(join(acct, '.config/gh')).isSymbolicLink()).toBe(false)
    expect(readlinkSync(join(acct, '.config/other'))).toBe(join(real, '.config/other'))
  })

  test('replaces a stale link above a shared path and leaves the real home untouched', () => {
    put(real, '.config/gh/hosts.yml')
    symlinkSync(join(real, '.config'), join(acct, '.config'))
    const before = tree(real)
    syncMirror(real, acct, { private: [], shared: ['.config/gh'] })
    expect(tree(real)).toEqual(before)
    expect(lstatSync(join(acct, '.config')).isSymbolicLink()).toBe(false)
    expect(readlinkSync(join(acct, '.config/gh'))).toBe(join(real, '.config/gh'))
  })

  describe('on a machine whose shared paths do not exist yet', () => {
    const fresh = {
      private: ['.gemini'],
      shared: ['.gemini/antigravity-cli/conversations', '.gemini/antigravity-cli/conversation_summaries.db', '.gemini/GEMINI.md'],
    }

    beforeEach(() => {
      rmSync(join(real, '.gemini'), { recursive: true, force: true })
    })

    test('creates the shared folders in the real home so two accounts write to one place', () => {
      const other = join(root, 'other')
      mkdirSync(other)
      syncMirror(real, acct, fresh)
      syncMirror(real, other, fresh)
      expect(lstatSync(join(real, '.gemini/antigravity-cli/conversations')).isDirectory()).toBe(true)
      writeFileSync(join(acct, '.gemini/antigravity-cli/conversations/c1.pb'), 'one')
      expect(readFileSync(join(other, '.gemini/antigravity-cli/conversations/c1.pb'), 'utf8')).toBe('one')
      expect(readFileSync(join(real, '.gemini/antigravity-cli/conversations/c1.pb'), 'utf8')).toBe('one')
    })

    test('links a shared file that does not exist yet so the first write lands in the real home', () => {
      syncMirror(real, acct, fresh)
      expect(lstatSync(join(real, '.gemini/antigravity-cli')).isDirectory()).toBe(true)
      expect(existsSync(join(real, '.gemini/GEMINI.md'))).toBe(false)
      writeFileSync(join(acct, '.gemini/GEMINI.md'), 'rules')
      expect(readFileSync(join(real, '.gemini/GEMINI.md'), 'utf8')).toBe('rules')
      syncMirror(real, acct, fresh)
      expect(readlinkSync(join(acct, '.gemini/GEMINI.md'))).toBe(join(real, '.gemini/GEMINI.md'))
      expect(lstatSync(join(real, '.gemini/GEMINI.md')).isFile()).toBe(true)
    })

    test('never deletes a folder or file the account home already holds', () => {
      put(acct, '.gemini/antigravity-cli/conversations/own.pb', 'mine')
      put(acct, '.gemini/GEMINI.md', 'own rules')
      syncMirror(real, acct, fresh)
      expect(readFileSync(join(acct, '.gemini/antigravity-cli/conversations/own.pb'), 'utf8')).toBe('mine')
      expect(lstatSync(join(acct, '.gemini/GEMINI.md')).isSymbolicLink()).toBe(false)
      expect(readFileSync(join(acct, '.gemini/GEMINI.md'), 'utf8')).toBe('own rules')
    })
  })

  test('exposes the macOS exclusions', () => {
    expect(MIRROR_SKIP).toEqual({ top: ['Library', '.Trash'], library: ['Keychains', 'Preferences'], preferences: ['com.apple.security.plist'] })
  })
})
