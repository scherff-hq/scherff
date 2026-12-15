import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contextLimit, contextUsage, parseUsageLine, readUsageSample } from '../src/index'

const line = (o: object) => JSON.stringify(o)
const asst = (usage: object, extra: object = {}) => line({ type: 'assistant', message: { model: 'm', usage }, ...extra })

const dirs: string[] = []
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-ctx-'))
  dirs.push(dir)
  return join(dir, 't.jsonl')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('usage parsing', () => {
  test('sums three fields, missing are zero, keeps the model', () => {
    expect(parseUsageLine(asst({ input_tokens: 5, cache_creation_input_tokens: 10, cache_read_input_tokens: 100 }))).toEqual({ used: 115, model: 'm' })
    expect(parseUsageLine(asst({ input_tokens: 7 }))?.used).toBe(7)
    expect(parseUsageLine(asst({ input_tokens: 'x' }))?.used).toBe(0)
  })

  test('last usage wins and sidechain is skipped', () => {
    const path = tmp()
    writeFileSync(
      path,
      `${[asst({ input_tokens: 1 }), asst({ input_tokens: 50 }), asst({ input_tokens: 999 }, { isSidechain: true }), line({ type: 'user', message: {} })].join('\n')}\n`,
    )
    expect(readUsageSample(path)?.used).toBe(50)
  })

  test('falls back to a bigger window when the tail has no usage', () => {
    const path = tmp()
    writeFileSync(path, `${asst({ input_tokens: 42 })}\n${`${line({ type: 'user', message: { content: 'x'.repeat(2000) } })}\n`.repeat(50)}`)
    expect(readUsageSample(path, 1024)?.used).toBe(42)
  })

  test('without growth it stops at the tail', () => {
    const path = tmp()
    writeFileSync(path, `${asst({ input_tokens: 42 })}\n${`${line({ type: 'user', message: { content: 'x'.repeat(4000) } })}\n`.repeat(80)}`)
    expect(readUsageSample(path, 256 * 1024, false)).toBeUndefined()
    expect(readUsageSample(path, 256 * 1024)?.used).toBe(42)
  })

  test('no usage returns undefined', () => {
    const path = tmp()
    writeFileSync(path, `${line({ type: 'user', message: {} })}\n`)
    expect(readUsageSample(path)).toBeUndefined()
    expect(readUsageSample('/nonexistent/x.jsonl')).toBeUndefined()
  })
})

describe('context limit', () => {
  test('limit selection, one million for the Claude 5 family and long-context models', () => {
    expect(contextLimit('claude-opus[1m]')).toBe(1_000_000)
    expect(contextLimit('claude-opus')).toBe(200_000)
    expect(contextLimit(undefined)).toBe(200_000)
    expect(contextLimit('claude-opus[1m]', 500_000)).toBe(500_000)
    expect(contextLimit('claude-opus-5-5')).toBe(1_000_000)
    expect(contextLimit('claude-sonnet-5')).toBe(1_000_000)
    expect(contextLimit('opus')).toBe(1_000_000)
    expect(contextLimit('claude-3-5-sonnet-20241022')).toBe(200_000)
  })

  test('usage above the limit raises it to one million, an override is never raised', () => {
    expect(contextLimit('mystery', undefined, 457_000)).toBe(1_000_000)
    expect(contextLimit('claude-3-5-sonnet-20241022', 200_000, 457_000)).toBe(200_000)
  })

  test('contextUsage returns numbers and the model only', () => {
    const path = tmp()
    writeFileSync(
      path,
      `${asst({ input_tokens: 10, cache_read_input_tokens: 799_990 }, { message: { model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 799_990 } } })}\n`,
    )
    expect(contextUsage(path)).toEqual({ used: 800_000, model: 'claude-opus-5-5', limit: 1_000_000 })
    expect(contextUsage(path, { limitOverride: 100_000 })?.limit).toBe(100_000)
    expect(contextUsage('/nonexistent/x.jsonl')).toBeUndefined()
  })

  test('a model-less sample above 200k is treated as a long-context session', () => {
    const path = tmp()
    writeFileSync(path, `${line({ type: 'assistant', message: { usage: { input_tokens: 457_000 } } })}\n`)
    expect(contextUsage(path)).toEqual({ used: 457_000, limit: 1_000_000 })
  })
})
