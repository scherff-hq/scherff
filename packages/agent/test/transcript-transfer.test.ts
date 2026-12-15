import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_TRANSFER_BYTES, TransferBuffer, encodeCwd, endsTurn, placeTranscript, rewriteTranscript } from '../src/index'
import { failureOf } from './support/failure'
import { SID } from './support/git'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const MAC_PATH = '/work/demo'
const SRV_PATH = '/srv/demo'

const userLine = (text: string, cwd = MAC_PATH) => JSON.stringify({ type: 'user', cwd, sessionId: SID, message: { role: 'user', content: text } })
const assistantLine = (text: string, cwd = MAC_PATH) =>
  JSON.stringify({ type: 'assistant', cwd, sessionId: SID, message: { role: 'assistant', content: [{ type: 'text', text }] } })
const omitted = (bytes: number) => JSON.stringify({ type: 'scherff-omitted', bytes })

function cwdOf(line: string | undefined): unknown {
  return (JSON.parse(line ?? '{}') as { cwd?: unknown }).cwd
}

describe('transcript rewrite', () => {
  test('placeholders are dropped and cwd fields point at the target path', () => {
    const lines = [userLine('a'), omitted(999), assistantLine('b'), 'not json', JSON.stringify({ type: 'scherff-omitted', bytes: 5, extra: 1 })]
    const out = rewriteTranscript(lines, SRV_PATH)
    expect(out.dropped).toBe(1)
    expect(out.lines).toHaveLength(4)
    expect(cwdOf(out.lines[0])).toBe(SRV_PATH)
    expect(cwdOf(out.lines[1])).toBe(SRV_PATH)
    expect(out.lines[2]).toBe('not json')
  })

  test('blank lines are removed and lines already at the target are kept as they are', () => {
    const own = userLine('a', SRV_PATH)
    expect(rewriteTranscript(['', '  ', own], SRV_PATH)).toEqual({ lines: [own], dropped: 0 })
  })

  test('a turn ends only when assistant text follows the last prompt', () => {
    expect(endsTurn([userLine('a'), assistantLine('b')])).toBe(true)
    expect(endsTurn([userLine('a'), assistantLine('b'), userLine('c')])).toBe(false)
    expect(endsTurn([])).toBe(true)
    expect(endsTurn([userLine('a'), JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'side' }] } })])).toBe(
      false,
    )
  })
})

describe('placing a transcript', () => {
  test('the transcript goes under the account config dir and an existing file is backed up', () => {
    const root = tempDir()
    const first = placeTranscript(root, SRV_PATH, SID, ['{"a":1}'], 10)
    expect(first.path).toBe(join(root, 'projects', encodeCwd(SRV_PATH), `${SID}.jsonl`))
    expect(first.backup).toBeUndefined()
    const second = placeTranscript(root, SRV_PATH, SID, ['{"a":2}'], 11)
    expect(second.backup).toBe(`${first.path}.bak-11`)
    expect(readFileSync(second.backup ?? '', 'utf8')).toBe('{"a":1}\n')
    expect(readFileSync(first.path, 'utf8')).toBe('{"a":2}\n')
    expect(existsSync(`${first.path}.tmp-11`)).toBe(false)
  })

  test('a session id that is not a uuid is refused before anything is written', () => {
    const root = tempDir()
    let code = ''
    try {
      placeTranscript(root, SRV_PATH, '../../etc/passwd', [], 12)
    } catch (e) {
      code = e instanceof Error ? e.message : ''
    }
    expect(code).toBe('invalid_command')
    expect(existsSync(join(root, 'projects'))).toBe(false)
  })
})

describe('TransferBuffer', () => {
  test('chunks add up and are taken once for the matching session', () => {
    const buffer = new TransferBuffer()
    expect(buffer.add('t1', SID, ['a', 'b'])).toBe(2)
    expect(buffer.add('t1', SID, ['c'])).toBe(3)
    expect(buffer.take('t1', 'other')).toBeUndefined()
    expect(buffer.take('t1', SID)).toEqual(['a', 'b', 'c'])
    expect(buffer.take('t1', SID)).toBeUndefined()
  })

  test('a new transfer of the same session replaces the old one', () => {
    const buffer = new TransferBuffer()
    buffer.add('t1', SID, ['old'])
    buffer.add('t2', SID, ['new'])
    expect(buffer.take('t1', SID)).toBeUndefined()
    expect(buffer.take('t2', SID)).toEqual(['new'])
  })

  test('a transfer over the size cap is dropped and refused', async () => {
    const buffer = new TransferBuffer()
    const huge = 'x'.repeat(MAX_TRANSFER_BYTES / 2)
    buffer.add('t1', SID, [huge])
    const failure = await failureOf(Promise.resolve().then(() => buffer.add('t1', SID, [huge, huge])))
    expect(failure.code).toBe('handoff_too_large')
    expect(buffer.take('t1', SID)).toBeUndefined()
  })
})
