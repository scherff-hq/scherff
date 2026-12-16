import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conversationTitle, encodeCwd, hasConversation, listPastSessions, transcriptTitle } from '../src/index'

const user = (content: unknown, extra: object = {}) => JSON.stringify({ type: 'user', message: { role: 'user', content }, ...extra })

const dirs: string[] = []
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture() {
  const root = tempDir('sh-proj-')
  const cwd = '/work/x/.cache/tools/scratch'
  const dir = join(root, encodeCwd(cwd))
  mkdirSync(dir, { recursive: true })
  const put = (id: string, lines: string[], mtime: number) => {
    const file = join(dir, `${id}.jsonl`)
    writeFileSync(file, `${lines.join('\n')}\n`)
    utimesSync(file, mtime, mtime)
  }
  return { root, cwd, put }
}

describe('resume index', () => {
  test('encodes cwd', () => {
    expect(encodeCwd('/work/x/.cache/tools/scratch')).toBe('-work-x--cache-tools-scratch')
  })

  test('encodes every non-alphanumeric character', () => {
    expect(encodeCwd('/x/my_repo')).toBe('-x-my-repo')
  })

  test('lists newest first and titles from first user prompt', () => {
    const { root, cwd, put } = fixture()
    put('aaaaaaaa-1', [JSON.stringify({ type: 'summary' }), user('older prompt')], 1000)
    put('bbbbbbbb-2', [user('<command-name>/clear</command-name>'), user([{ type: 'text', text: 'x'.repeat(80) }]), user('second')], 3000)
    put('cccccccc-3', [user('side', { isSidechain: true }), user('middle prompt\nwith newline')], 2000)
    const list = listPastSessions(root, cwd)
    expect(list.map((p) => p.sessionId)).toEqual(['bbbbbbbb-2', 'cccccccc-3', 'aaaaaaaa-1'])
    expect(list[0]?.title).toBe('x'.repeat(50))
    expect(list[1]?.title).toBe('middle prompt with newline')
    expect(list[0]?.cwd).toBe(cwd)
    expect(list[0]?.mtime).toBe(3000 * 1000)
  })

  test('respects limit and missing directory', () => {
    const { root, cwd, put } = fixture()
    for (let i = 0; i < 5; i++) put(`s${String(i)}`, [user(`p${String(i)}`)], 100 + i)
    expect(listPastSessions(root, cwd, 2).map((p) => p.sessionId)).toEqual(['s4', 's3'])
    expect(listPastSessions(root, '/nope')).toEqual([])
  })

  test('lists the ai title from the tail and a custom title beats it', () => {
    const { root, cwd, put } = fixture()
    const ai = (title: string) => JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: 'a' })
    put('aaaaaaaa-1', [user('Report-1.csv first message'), ai('old'), ai('Report-1.csv row count')], 2000)
    put('bbbbbbbb-2', [user('no title here')], 1000)
    put('cccccccc-3', [user('custom first'), JSON.stringify({ type: 'custom-title', customTitle: 'my name' }), ai('ai name')], 3000)
    expect(listPastSessions(root, cwd).map((p) => p.title)).toEqual(['my name', 'Report-1.csv row count', 'no title here'])
    expect(listPastSessions(root, cwd, 1).map((p) => p.sessionId)).toEqual(['cccccccc-3'])
  })
})

describe('transcript title', () => {
  const file = (body: string) => {
    const path = join(tempDir('sh-tt-'), 't.jsonl')
    writeFileSync(path, body)
    return path
  }
  const ai = (title: string) => `${JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: 's' })}\n`
  const filler = (bytes: number) => `${JSON.stringify({ type: 'assistant', message: { content: 'x'.repeat(1000) } })}\n`.repeat(Math.ceil(bytes / 1040))

  test('last ai title in the tail wins', () => {
    const path = file(`${user('hi')}\n${ai('one')}${filler(400_000)}${ai('two')}${ai('three')}`)
    const scans = new Map<string, string | null>()
    expect(transcriptTitle(path, scans)).toBe('three')
    expect(scans.size).toBe(0)
  })

  test('custom title beats ai title and whitespace is squashed', () => {
    const path = file(`${ai('a')}${JSON.stringify({ type: 'custom-title', customTitle: '  my   name ' })}\n${ai('b')}`)
    expect(transcriptTitle(path, new Map())).toBe('my name')
  })

  test('no title lines gives undefined', () => {
    expect(transcriptTitle(file(`${user('hi')}\n`), new Map())).toBeUndefined()
    expect(transcriptTitle('/nonexistent/x.jsonl', new Map())).toBeUndefined()
  })

  test('title only near the start of a large file is found by one full scan', () => {
    const path = file(`${user('hi')}\n${ai('early')}${filler(3_000_000)}`)
    const scans = new Map<string, string | null>()
    expect(transcriptTitle(path, scans)).toBe('early')
    expect(scans.get(path)).toBe('early')
    writeFileSync(path, `${user('hi')}\n${ai('later')}${filler(3_000_000)}`)
    expect(transcriptTitle(path, scans)).toBe('early')
    appendFileSync(path, ai('fresh'))
    expect(transcriptTitle(path, scans)).toBe('fresh')
  })

  test('a fork titled by Claude takes the title of the session it was forked from', () => {
    const { root, cwd, put } = fixture()
    const custom = (title: string, id: string) => JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: id })
    const forked = (id: string) => user('hi', { forkedFrom: { sessionId: id, messageUuid: 'm1' } })
    put('parent-1', [user('start'), custom('my plan', 'parent-1')], 1000)
    put('fork-1', [forked('parent-1'), custom('Branched session (Branch 2)', 'fork-1')], 2000)
    put('fork-2', [forked('fork-1'), custom('Branched session (Branch 3)', 'fork-2')], 3000)
    const dir = join(root, encodeCwd(cwd))
    expect(transcriptTitle(join(dir, 'fork-1.jsonl'), new Map())).toBe('my plan')
    expect(transcriptTitle(join(dir, 'fork-2.jsonl'), new Map())).toBe('my plan')
    expect(listPastSessions(root, cwd).map((p) => p.title)).toEqual(['my plan', 'my plan', 'my plan'])
  })

  test('a fork keeps its own title when it was renamed or the parent is gone or untitled', () => {
    const { root, cwd, put } = fixture()
    const custom = (title: string) => JSON.stringify({ type: 'custom-title', customTitle: title })
    const forked = (id: string) => user('hi', { forkedFrom: { sessionId: id } })
    put('parent-1', [user('start'), custom('my plan')], 1000)
    put('renamed', [forked('parent-1'), custom('my own name')], 2000)
    put('orphan', [forked('missing'), custom('Branched session (Branch 2)')], 3000)
    put('bare-parent', [user('start')], 1000)
    put('bare-fork', [forked('bare-parent'), custom('Branched session (Branch 2)')], 4000)
    const dir = join(root, encodeCwd(cwd))
    expect(transcriptTitle(join(dir, 'renamed.jsonl'), new Map())).toBe('my own name')
    expect(transcriptTitle(join(dir, 'orphan.jsonl'), new Map())).toBe('Branched session (Branch 2)')
    expect(transcriptTitle(join(dir, 'bare-fork.jsonl'), new Map())).toBe('Branched session (Branch 2)')
  })

  test('has conversation', () => {
    const scans = new Map<string, string | null>()
    expect(hasConversation(file(`${user('hi')}\n`), scans)).toBe(true)
    expect(hasConversation(file(ai('t')), scans)).toBe(true)
    expect(hasConversation(file(''), scans)).toBe(false)
    expect(hasConversation(file(`${user('<command-name>/clear</command-name>')}\n`), scans)).toBe(false)
    expect(hasConversation('/nonexistent/x.jsonl', scans)).toBe(false)
  })
})

describe('conversationTitle', () => {
  test('unwraps a channel prompt whose tag carries the delivered attributes in either order', () => {
    expect(conversationTitle('<channel source="scherff" delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul">\nfix the build\n</channel>')).toBe(
      'fix the build',
    )
    expect(conversationTitle('<channel delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul" source="scherff">\nfix the build\n</channel>')).toBe(
      'fix the build',
    )
  })
})
