import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TranscriptCost } from '../src/cost/transcript-cost'
import { SessionTable } from '../src/index'
import { cleanupDirs, hookEvent as ev, tempDir, tempState } from './support/sessions'

afterEach(cleanupDirs)

const line = (o: object) => JSON.stringify(o)
const asst = (usage: object) => line({ type: 'assistant', message: { model: 'm', usage } }) + '\n'
const big = () => (line({ type: 'user', message: { content: 'x'.repeat(4000) } }) + '\n').repeat(80)

describe('context gauge', () => {
  test('a Stop hook sets the model, used tokens and the configured limit', () => {
    const dir = tempDir()
    const path = join(dir, 't.jsonl')
    writeFileSync(path, asst({ input_tokens: 50_000 }))
    const table = new SessionTable({ state: tempState(), projectsDir: dir, contextLimit: 100_000 })
    table.onBridgeHello({ tag: 't1', cwd: '/x', name: 'a' })
    table.applyHook({ tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/x', transcript_path: path })
    expect(table.get('t1')).toMatchObject({ model: 'm', contextUsed: 50_000, contextLimit: 100_000 })
  })

  test("the model's context is the limit when it is known, ahead of the configured one", () => {
    const dir = tempDir()
    const path = join(dir, 't.jsonl')
    writeFileSync(path, asst({ input_tokens: 50_000 }))
    const asked: unknown[][] = []
    const modelContext = (accountId: string, model: string) => {
      asked.push([accountId, model])
      return accountId === 'gem' ? 196_608 : undefined
    }
    const table = new SessionTable({ state: tempState(), projectsDir: dir, contextLimit: 100_000, modelContext })
    table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'gem' })
    table.applyHook({ tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/x', transcript_path: path })
    expect(table.get('t1')).toMatchObject({ contextUsed: 50_000, contextLimit: 196_608 })
    table.onBridgeHello({ tag: 't2', cwd: '/x', account: 'h2' })
    table.applyHook({ tag: 't2', hook_event_name: 'Stop', session_id: 's2', cwd: '/x', transcript_path: path })
    expect(table.get('t2')?.contextLimit).toBe(100_000)
    expect(asked).toContainEqual(['gem', 'm'])
  })

  test('a restored session gets the gauge on bridge hello', () => {
    const dir = tempDir()
    const projects = join(dir, 'projects')
    mkdirSync(join(projects, '-x-demo'), { recursive: true })
    writeFileSync(join(projects, '-x-demo', 'sess-9.jsonl'), asst({ input_tokens: 50_000 }))
    const state = tempState()
    const first = new SessionTable({ state, projectsDir: projects, contextLimit: 100_000 })
    first.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    first.applyHook({ tag: 't1', hook_event_name: 'UserPromptSubmit', session_id: 'sess-9', cwd: '/x/demo' })
    const second = new SessionTable({ state, projectsDir: projects, contextLimit: 100_000 })
    expect(second.onBridgeHello({ tag: 't1', cwd: '/x/demo' })).toMatchObject({ contextUsed: 50_000, contextLimit: 100_000 })
  })

  test('a reconnecting bridge refreshes the gauge', () => {
    const dir = tempDir()
    const path = join(dir, 't.jsonl')
    writeFileSync(path, '')
    const table = new SessionTable({ state: tempState(), projectsDir: dir, contextLimit: 100_000 })
    table.onBridgeHello({ tag: 't1', cwd: '/x' })
    table.applyHook({ tag: 't1', hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/x', transcript_path: path })
    expect(table.get('t1')?.contextUsed).toBeUndefined()
    writeFileSync(path, asst({ input_tokens: 20_000 }))
    table.onBridgeGone('t1')
    expect(table.onBridgeHello({ tag: 't1', cwd: '/x' })).toMatchObject({ contextUsed: 20_000, contextLimit: 100_000 })
  })

  test('SessionStart computes the gauge and clears it for a fresh transcript', () => {
    const dir = tempDir()
    const old = join(dir, 'old.jsonl')
    const fresh = join(dir, 'fresh.jsonl')
    writeFileSync(old, asst({ input_tokens: 30_000 }))
    writeFileSync(fresh, '')
    const table = new SessionTable({ state: tempState(), projectsDir: dir, contextLimit: 100_000 })
    table.onBridgeHello({ tag: 't1', cwd: '/x' })
    table.applyHook({ tag: 't1', hook_event_name: 'SessionStart', source: 'resume', session_id: 's1', cwd: '/x', transcript_path: old })
    expect(table.get('t1')).toMatchObject({ contextUsed: 30_000, contextLimit: 100_000 })
    table.applyHook({ tag: 't1', hook_event_name: 'SessionStart', source: 'clear', session_id: 's2', cwd: '/x', transcript_path: fresh })
    expect(table.get('t1')?.contextUsed).toBeUndefined()
    expect(table.get('t1')?.contextLimit).toBeUndefined()
  })

  test('hello reads only the tail but Stop finds older usage', () => {
    const dir = tempDir()
    const path = join(dir, 't.jsonl')
    writeFileSync(path, asst({ input_tokens: 40_000 }) + big())
    const table = new SessionTable({ state: tempState(), projectsDir: dir, contextLimit: 100_000 })
    table.onBridgeHello({ tag: 't1', cwd: '/x' })
    table.applyHook({ tag: 't1', hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/x', transcript_path: path })
    table.onBridgeGone('t1')
    expect(table.onBridgeHello({ tag: 't1', cwd: '/x' }).contextUsed).toBeUndefined()
    table.applyHook({ tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/x', transcript_path: path })
    expect(table.get('t1')).toMatchObject({ contextUsed: 40_000, contextLimit: 100_000 })
  })
})

describe('titles from transcripts', () => {
  test('the first prompt of a restored transcript becomes the conversation title', () => {
    const dir = tempDir()
    const projects = join(dir, 'projects')
    mkdirSync(join(projects, '-x-demo'), { recursive: true })
    writeFileSync(join(projects, '-x-demo', 'sess-9.jsonl'), line({ type: 'user', message: { content: 'fix the parser' } }) + '\n')
    const state = tempState()
    const first = new SessionTable({ state, projectsDir: projects })
    first.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    first.applyHook(ev({ session_id: 'sess-9' }))
    const second = new SessionTable({ state, projectsDir: projects })
    expect(second.onBridgeHello({ tag: 't1', cwd: '/x/demo' }).conversationTitle).toBe('fix the parser')
  })

  test('hasConversation reads the transcript of the session', () => {
    const dir = tempDir()
    const path = join(dir, 't.jsonl')
    writeFileSync(path, line({ type: 'user', message: { content: 'hello there' } }) + '\n')
    const table = new SessionTable({ state: tempState(), projectsDir: dir })
    const s = table.onBridgeHello({ tag: 't1', cwd: '/x' })
    expect(table.hasConversation(s)).toBe(false)
    table.applyHook(ev({ transcript_path: path }))
    expect(table.hasConversation(s)).toBe(true)
  })
})

describe('cost of a session on an API connection', () => {
  test('a message written after Stop is counted when the cost is refreshed', () => {
    const dir = tempDir()
    const path = join(dir, 't.jsonl')
    writeFileSync(path, '')
    const transcripts = new TranscriptCost({ priceOf: () => undefined })
    const table = new SessionTable({ state: tempState(), projectsDir: dir, cost: { transcripts, apiKind: () => 'anthropic' } })
    table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'c1' })
    table.applyHook({ tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/x', transcript_path: path })
    expect(table.get('t1')?.cost).toBeUndefined()
    writeFileSync(path, asst({ input_tokens: 20 }))
    expect(table.refreshCostOf('t1')).toBe(true)
    expect(table.get('t1')?.cost).toEqual({ tokens: 20 })
    expect(table.refreshCostOf('t1')).toBe(false)
    expect(table.refreshCostOf('missing')).toBe(false)
  })
})

describe('cost of a session without an API connection', () => {
  test('a table without a connection never shows a cost', () => {
    const dir = tempDir()
    const path = join(dir, 't.jsonl')
    writeFileSync(path, line({ type: 'assistant', message: { id: 'm1', model: 'm', usage: { input_tokens: 5 } } }) + '\n')
    const table = new SessionTable({ state: tempState(), projectsDir: dir })
    table.onBridgeHello({ tag: 't1', cwd: '/x', name: 'a' })
    table.applyHook({ tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/x', transcript_path: path })
    expect(table.get('t1')?.cost).toBeUndefined()
  })
})
