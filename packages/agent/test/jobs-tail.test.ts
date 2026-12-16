import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compilePatterns, fileBytes, fileStat, readNewLines, scanLines } from '../src/index'

const dirs: string[] = []
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-jobs-'))
  dirs.push(dir)
  return join(dir, 'job.log')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const limits = { chunkBytes: 16, budgetBytes: 1024 }
const scan = { maxLineChars: 4096, outOfTime: () => false }

describe('readNewLines', () => {
  test('reads whole lines only and leaves a partial last line for the next read', () => {
    const file = temp()
    writeFileSync(file, 'one\ntwo\nthr')
    const first = readNewLines(fileBytes, file, 0, limits)
    expect(first).toMatchObject({ lines: ['one', 'two'], offset: 8 })
    appendFileSync(file, 'ee\n')
    expect(readNewLines(fileBytes, file, first.offset, limits)).toMatchObject({ lines: ['three'], offset: 14 })
  })

  test('reading again at the end returns nothing and keeps the offset', () => {
    const file = temp()
    writeFileSync(file, 'a\n')
    expect(readNewLines(fileBytes, file, 2, limits)).toMatchObject({ lines: [], offset: 2 })
  })

  test('a missing file reads as empty', () => {
    expect(readNewLines(fileBytes, `${temp()}.none`, 0, limits)).toMatchObject({ lines: [], offset: 0 })
  })

  test('lines longer than the chunk are still found across chunks', () => {
    const file = temp()
    const long = 'x'.repeat(40)
    writeFileSync(file, `${long}\nend\n`)
    const result = readNewLines(fileBytes, file, 0, limits)
    expect(result.lines).toEqual([long, 'end'])
    expect(result.offset).toBe(long.length + 1 + 4)
  })

  test('stops at the byte budget and resumes from the offset', () => {
    const file = temp()
    writeFileSync(file, 'aaaa\nbbbb\ncccc\ndddd\n')
    const first = readNewLines(fileBytes, file, 0, { chunkBytes: 5, budgetBytes: 10 })
    expect(first.lines).toEqual(['aaaa', 'bbbb'])
    const rest = readNewLines(fileBytes, file, first.offset, limits)
    expect(rest.lines).toEqual(['cccc', 'dddd'])
  })

  test('carriage returns split progress updates into lines and CRLF is one break', () => {
    const file = temp()
    writeFileSync(file, 'a\r\nb\rc\n')
    expect(readNewLines(fileBytes, file, 0, limits).lines).toEqual(['a', 'b', 'c'])
  })

  test('a trailing carriage return ends a line so progress bars update', () => {
    const file = temp()
    writeFileSync(file, 'p1\rp2\r')
    const first = readNewLines(fileBytes, file, 0, limits)
    expect(first).toMatchObject({ lines: ['p1', 'p2'], offset: 6 })
    appendFileSync(file, 'p3\r')
    expect(readNewLines(fileBytes, file, first.offset, limits)).toMatchObject({ lines: ['p3'], offset: 9 })
  })

  test('reports where each line ends', () => {
    const file = temp()
    writeFileSync(file, 'ab\r\ncd\nef\n')
    expect(readNewLines(fileBytes, file, 0, limits).ends).toEqual([3, 7, 10])
  })

  test('a budget cut inside a line never splits a multi byte character', () => {
    const file = temp()
    writeFileSync(file, `${'ç'.repeat(8)}\n`)
    const first = readNewLines(fileBytes, file, 0, { chunkBytes: 3, budgetBytes: 7 })
    expect(first.lines.join('')).not.toContain('\uFFFD')
    expect(first.offset % 2).toBe(0)
    const rest = readNewLines(fileBytes, file, first.offset, limits)
    expect(first.lines.join('') + rest.lines.join('')).toBe('ç'.repeat(8))
  })

  test('multi byte characters survive a chunk boundary', () => {
    const file = temp()
    const text = 'çğüşİ'.repeat(6)
    writeFileSync(file, `${text}\n`)
    expect(readNewLines(fileBytes, file, 0, { chunkBytes: 7, budgetBytes: 1024 }).lines).toEqual([text])
  })
})

describe('readNewLines final read', () => {
  test('an unfinished last line stays unread normally and is returned as a line when final', () => {
    const file = temp()
    writeFileSync(file, 'one\nPASS 23')
    expect(readNewLines(fileBytes, file, 0, limits)).toMatchObject({ lines: ['one'], offset: 4 })
    expect(readNewLines(fileBytes, file, 4, { ...limits, final: true })).toMatchObject({ lines: ['PASS 23'], offset: 11 })
    expect(readNewLines(fileBytes, file, 0, { ...limits, final: true })).toMatchObject({ lines: ['one', 'PASS 23'], offset: 11 })
  })

  test('a final read of a multi byte tail keeps its characters', () => {
    const file = temp()
    writeFileSync(file, 'çğ')
    expect(readNewLines(fileBytes, file, 0, { chunkBytes: 3, budgetBytes: 1024, final: true })).toMatchObject({ lines: ['çğ'], offset: 4 })
  })
})

describe('readNewLines deadline', () => {
  test('stops decoding lines once out of time but always returns the first line, with exact offsets', () => {
    const file = temp()
    writeFileSync(file, 'a\n\nbb\nccc\n')
    const first = readNewLines(fileBytes, file, 0, { ...limits, outOfTime: () => true })
    expect(first).toMatchObject({ lines: ['a'], ends: [2], offset: 3 })
    const second = readNewLines(fileBytes, file, first.offset, { ...limits, outOfTime: () => true })
    expect(second).toMatchObject({ lines: ['bb'], offset: 6 })
    const rest = readNewLines(fileBytes, file, second.offset, limits)
    expect(rest).toMatchObject({ lines: ['ccc'], offset: 10 })
  })

  test('reading stops decoding after the deadline passes in the middle of a chunk', () => {
    const file = temp()
    writeFileSync(file, 'a\nb\nc\nd\n')
    let calls = 0
    const result = readNewLines(fileBytes, file, 0, { ...limits, outOfTime: () => (calls += 1) > 1 })
    expect(result.lines).toEqual(['a', 'b'])
    expect(result.offset).toBe(4)
  })
})

describe('files that are not regular', () => {
  test('a directory reads as empty and is not a file', () => {
    const dir = temp()
    mkdirSync(dir)
    expect(fileBytes(dir, 0, 16)).toEqual(new Uint8Array(0))
    expect(fileStat(dir)?.isFile).toBe(false)
  })

  test('a fifo reads as empty without blocking', () => {
    const fifo = temp()
    Bun.spawnSync(['mkfifo', fifo])
    expect(fileBytes(fifo, 0, 16)).toEqual(new Uint8Array(0))
    expect(fileStat(fifo)?.isFile).toBe(false)
  })

  test('a regular file is a file', () => {
    const file = temp()
    writeFileSync(file, 'x')
    expect(fileStat(file)).toMatchObject({ size: 1, isFile: true })
  })
})

describe('scanLines', () => {
  const lines = ['RUN alpha', 'PASS alpha', 'RUN beta', 'FAIL beta', 'DIFF beta', 'RUN gamma', 'PASS gamma', 'noise']

  test('counts done, fail and diff and keeps the last current match', () => {
    const matcher = compilePatterns({ done: '^PASS', fail: '^FAIL', diff: '^DIFF', current: '^RUN (\\S+)' })
    if ('invalid' in matcher) throw new Error('unexpected')
    expect(scanLines(matcher, lines, scan)).toMatchObject({ done: 2, fail: 1, diff: 1, current: 'gamma' })
  })

  test('without patterns nothing is counted', () => {
    const matcher = compilePatterns(undefined)
    if ('invalid' in matcher) throw new Error('unexpected')
    expect(scanLines(matcher, lines, scan)).toMatchObject({ done: 0, fail: 0, diff: 0 })
  })

  test('a current pattern without a capture group uses the whole match', () => {
    const matcher = compilePatterns({ current: 'RUN \\w+' })
    if ('invalid' in matcher) throw new Error('unexpected')
    expect(scanLines(matcher, lines, scan).current).toBe('RUN gamma')
  })

  test('stops when out of time after at least one line and reports how many it handled', () => {
    const matcher = compilePatterns({ done: '^PASS' })
    if ('invalid' in matcher) throw new Error('unexpected')
    expect(scanLines(matcher, ['PASS', 'PASS', 'PASS'], { maxLineChars: 100, outOfTime: () => true })).toMatchObject({ done: 1, processed: 1 })
  })

  test('only the first characters of a long line are matched', () => {
    const matcher = compilePatterns({ done: 'end$' })
    if ('invalid' in matcher) throw new Error('unexpected')
    expect(scanLines(matcher, [`${'x'.repeat(50)}end`], { maxLineChars: 10, outOfTime: () => false }).done).toBe(0)
  })

  test('an invalid pattern names its key', () => {
    expect(compilePatterns({ done: '(' })).toEqual({ invalid: 'done' })
  })

  test('a current value is cut to the allowed length', () => {
    const matcher = compilePatterns({ current: '^(.*)$' })
    if ('invalid' in matcher) throw new Error('unexpected')
    expect(scanLines(matcher, ['y'.repeat(1000)], scan).current?.length).toBeLessThan(1000)
  })
})
