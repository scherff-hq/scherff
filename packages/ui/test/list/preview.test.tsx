import { expect, test } from 'bun:test'
import { t } from '@scherff/sdk/browser'
import type { Block, Message } from '@scherff/sdk/browser'
import { applyEvent, en, mergeMessages, tr } from '@scherff/client'
import { act, conversation, liveEntry, message, must, rig, rowOf, ulid, within } from './support'
import type { ListRig } from './support'

const sub = (r: ListRig, n = 1): string => must(within(rowOf(r, n), 'sub')).textContent

const last = (blocks: Block[], extra: Partial<Message> = {}): Message => message(50, ulid(1), { blocks, ...extra })

function withLast(blocks: Block[], extra: Partial<Message> = {}, locale: 'en' | 'tr' = 'en'): ListRig {
  return rig({ locale, conversations: [conversation(1)], boot: { lastMessages: [last(blocks, extra)] } })
}

test('the sub line shows the text of the last message instead of the status line', () => {
  const r = rig({ conversations: [conversation(1, { cwd: '/work/api' })], live: [1], boot: { lastMessages: [message(7, ulid(1))] } })
  expect(sub(r)).toBe('Message 7')
})

test('only the first meaningful line shows, with markdown marks removed and spaces collapsed', () => {
  expect(sub(withLast([{ type: 'markdown', text: '\n\n## **Done**   with  `the` thing\nsecond line' }]))).toBe('Done with the thing')
})

test('the preview is cut at 140 characters', () => {
  expect(sub(withLast([{ type: 'markdown', text: 'x'.repeat(300) }]))).toBe('x'.repeat(140))
})

test('a table shows its header, code its first line and a notice its catalog text', () => {
  expect(sub(withLast([{ type: 'table', header: ['Name', 'Size'], rows: [['a', '1']] }]))).toBe('Name Size')
  expect(sub(withLast([{ type: 'code', text: '\nconst a = 1\nconst b = 2' }]))).toBe('const a = 1')
  const notice: Block = { type: 'notice', code: 'machine_offline', params: { machine: 'mac' } }
  expect(sub(withLast([notice]))).toBe(t('en', 'machine_offline', { machine: 'mac' }))
  expect(sub(withLast([notice], {}, 'tr'))).toBe(t('tr', 'machine_offline', { machine: 'mac' }))
})

test('a file shows its caption, or its name when it has none', () => {
  const file = { type: 'file', fileId: ulid(9), name: 'report.pdf', size: 3, mime: 'application/pdf' } as const
  expect(sub(withLast([{ ...file, caption: 'Here it is' }]))).toBe('Here it is')
  expect(sub(withLast([file]))).toBe('\u{1F4CE} report.pdf')
})

test('a question shows its text and a permission its description', () => {
  expect(
    sub(withLast([{ type: 'question', askId: ulid(8), index: 0, question: 'Which one?', options: [], multiSelect: false, preview: '', selected: [] }])),
  ).toBe('Which one?')
  expect(sub(withLast([{ type: 'permission', permissionId: ulid(8), tool: 'Bash', description: 'Run the tests', preview: '', state: 'open' }]))).toBe(
    'Run the tests',
  )
})

test('a message without any text block leaves the usual status line', () => {
  const r = rig({
    conversations: [conversation(1, { cwd: '/work/api' })],
    live: [1],
    boot: { lastMessages: [last([{ type: 'context', used: 1, limit: 2 }])] },
  })
  expect(sub(r)).toBe(`${en['list.live']} · mac · api`)
})

test('a deleted last message shows the deleted label in the user language', () => {
  expect(sub(withLast([{ type: 'markdown', text: 'secret' }], { deletedAt: 9 }))).toBe(en['list.deleted_message'])
  expect(sub(withLast([{ type: 'markdown', text: 'secret' }], { deletedAt: 9 }, 'tr'))).toBe(tr['list.deleted_message'])
})

test('a draft still wins over the preview, and the preview wins over the status line', () => {
  const r = withLast([{ type: 'markdown', text: 'hello' }])
  act(() => {
    r.state.drafts.set(ulid(1), 'typing')
  })
  act(() => {
    applyEvent(r.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(1) })
  })
  expect(sub(r)).toBe(`${en['list.draft']} typing`)
})

test('a new message replaces the preview and a removed last message shows the deleted preview', () => {
  const r = withLast([{ type: 'markdown', text: 'old' }])
  act(() => {
    mergeMessages(r.state, ulid(1), [message(40, ulid(1), { blocks: [{ type: 'markdown', text: 'older' }] }), last([{ type: 'markdown', text: 'old' }])])
  })
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 1, at: 1, message: message(60, ulid(1)) })
  })
  expect(sub(r)).toBe('Message 60')
  act(() => {
    applyEvent(r.state, { type: 'message.deleted', seq: 2, at: 1, id: ulid(60), conversationId: ulid(1) })
  })
  expect(sub(r)).toBe('Deleted message')
  act(() => {
    applyEvent(r.state, { type: 'message.deleted', seq: 3, at: 1, id: ulid(50), conversationId: ulid(1) })
  })
  expect(sub(r)).toBe('Deleted message')
})

test('a live row without any message keeps the status line', () => {
  const r = rig({ conversations: [conversation(1)], live: [1] })
  expect(r.state.dashboard?.sessions[0]).toEqual(liveEntry(1))
  expect(sub(r)).toBe(`${en['list.live']} · mac`)
})
