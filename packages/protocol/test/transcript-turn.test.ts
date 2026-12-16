import { describe, expect, test } from 'bun:test'
import { MAX_BATCH_BYTES, byteSize, chunkItems, endsTurn, userPrompt, wipNeeded } from '../src/index'

const userLine = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } })
const assistantLine = (text: string) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })

describe('endsTurn', () => {
  test('a turn ends only when assistant text follows the last prompt', () => {
    expect(endsTurn([userLine('a'), assistantLine('b')])).toBe(true)
    expect(endsTurn([userLine('a'), assistantLine('b'), userLine('c')])).toBe(false)
    expect(endsTurn([])).toBe(true)
    expect(endsTurn([userLine('a'), JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'side' }] } })])).toBe(
      false,
    )
  })
})

describe('userPrompt', () => {
  const channel = (content: string) => ({ type: 'user', origin: { kind: 'channel' }, message: { role: 'user', content } })

  test('unwraps a channel tag that carries the delivered attributes in either order', () => {
    expect(userPrompt(channel('<channel source="scherff" delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul">\nhello\n</channel>'))).toBe('hello')
    expect(userPrompt(channel('<channel delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul" source="scherff">\nhello\n</channel>'))).toBe('hello')
  })
})

describe('chunkItems', () => {
  test('keeps each chunk within the byte budget including the envelope', () => {
    const items = Array.from({ length: 10 }, () => 'x'.repeat(8))
    const chunks = chunkItems(items, 100, 40, 10)
    for (const c of chunks) expect(10 + Buffer.byteLength(JSON.stringify(c)) - 2).toBeLessThanOrEqual(40)
    expect(chunks.flat()).toEqual(items)
    expect(byteSize('ğ')).toBe(4)
    expect(MAX_BATCH_BYTES).toBe(900 * 1024)
  })

  test('also splits by item count', () => {
    expect(chunkItems(['a', 'b', 'c'], 2, 1000, 0).map((c) => c.length)).toEqual([2, 1])
  })
})

describe('wipNeeded', () => {
  const state = { repo: true as const, clean: true, changes: 0, untracked: [], untrackedCount: 0, pushed: true }
  test('needs a WIP commit for unpushed work, changes or opted-in untracked files', () => {
    expect(wipNeeded(state, true)).toBe(false)
    expect(wipNeeded({ ...state, pushed: false }, false)).toBe(true)
    expect(wipNeeded({ ...state, changes: 1 }, false)).toBe(true)
    expect(wipNeeded({ ...state, untrackedCount: 2 }, false)).toBe(false)
    expect(wipNeeded({ ...state, untrackedCount: 2 }, true)).toBe(true)
  })
})
