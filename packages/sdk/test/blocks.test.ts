import { describe, expect, test } from 'bun:test'
import { blockSchema, type Block } from '../src/index'
import { ID } from './support'

const subagents = {
  now: 5,
  runningCount: 1,
  finishedCount: 0,
  running: [{ description: 'scan', startedAt: 1, lastActivityAt: 2 }],
  finished: [],
}

const blocks: Block[] = [
  { type: 'markdown', text: 'hi' },
  { type: 'code', text: 'x = 1', lang: 'ts' },
  { type: 'table', header: ['a', 'b'], rows: [['1', '2']] },
  {
    type: 'question',
    askId: ID,
    index: 0,
    question: 'Which?',
    header: 'Pick',
    options: [{ label: 'A', description: 'first' }, { label: 'B' }],
    multiSelect: true,
    preview: 'p',
    selected: [0],
    answer: 'A',
  },
  { type: 'permission', permissionId: ID, tool: 'Bash', description: 'run', preview: 'ls', state: 'open', note: 'allowed' },
  {
    type: 'permission',
    permissionId: ID,
    tool: 'shell',
    description: 'run',
    preview: 'ls',
    state: 'allowed',
    options: [
      { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' },
      { optionId: 'cancel', name: 'Reject', kind: 'reject_once' },
    ],
    chosen: 'Allow',
  },
  { type: 'quote', text: 'thinking' },
  { type: 'screen', text: 'prompt' },
  { type: 'status', calls: [{ id: 'c1', tool: 'Read', summary: 'a.ts', state: 'running' }] },
  { type: 'file', fileId: ID, name: 'a.txt', size: 3, mime: 'text/plain', caption: 'c' },
  { type: 'notice', code: 'queued', params: { n: 1 } },
  { type: 'context', used: 10, limit: 100 },
  { type: 'subagents', snapshot: subagents, stopped: false },
  { type: 'held', entries: [{ id: ID, text: 'later' }], stalled: false, provider: 'Claude', similar: [[0, 1]] },
]

describe('blocks', () => {
  for (const block of blocks) {
    test(`${block.type} round-trips`, () => {
      expect(blockSchema.parse(JSON.parse(JSON.stringify(block)))).toEqual(block)
    })
  }

  test('an unknown type is rejected', () => {
    expect(blockSchema.safeParse({ type: 'video', text: 'x' }).success).toBe(false)
  })

  test('question.selected holds option indexes only', () => {
    const question = { ...blocks[3], selected: ['A'] }
    expect(blockSchema.safeParse(question).success).toBe(false)
    expect(blockSchema.safeParse({ ...blocks[3], selected: [-1] }).success).toBe(false)
    expect(blockSchema.safeParse({ ...blocks[3], selected: [0.5] }).success).toBe(false)
  })

  test('permission options are capped at 8 and chosen at 120 characters', () => {
    const base = { type: 'permission', permissionId: ID, tool: 't', description: 'd', preview: 'p', state: 'open' }
    const option = (n: number) => ({ optionId: `o${String(n)}`, name: 'A', kind: 'allow_once' })
    expect(blockSchema.safeParse({ ...base, options: Array.from({ length: 8 }, (_, i) => option(i)) }).success).toBe(true)
    expect(blockSchema.safeParse({ ...base, options: Array.from({ length: 9 }, (_, i) => option(i)) }).success).toBe(false)
    expect(blockSchema.safeParse({ ...base, chosen: 'c'.repeat(121) }).success).toBe(false)
  })

  test('a notice with an unknown code is rejected', () => {
    expect(blockSchema.safeParse({ type: 'notice', code: 'nope' }).success).toBe(false)
  })

  test('a permission state outside the four is rejected', () => {
    expect(blockSchema.safeParse({ ...blocks[4], state: 'maybe' }).success).toBe(false)
  })
})
