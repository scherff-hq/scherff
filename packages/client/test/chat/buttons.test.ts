import { expect, test } from 'bun:test'
import type { Message } from '@scherff/sdk/browser'
import { buttonRows } from '../../src/index'

const ID = (n: number): string => `01H${String(n).padStart(23, '0')}`

function card(extra: Partial<Message>): Message {
  return { id: ID(1), conversationId: ID(2), author: { kind: 'session' }, blocks: [], actions: [], notify: false, createdAt: 1, ...extra }
}

test('rows keep their order, empty rows are dropped and labels come from text or the catalogue', () => {
  const message = card({
    actions: [
      [
        { id: ID(10), action: { type: 'permission.verdict', permissionId: ID(5), verdict: 'allow' }, label: { text: 'Allow it' } },
        { id: ID(11), action: { type: 'permission.verdict', permissionId: ID(5), verdict: 'deny' }, label: { code: 'action_stale' } },
      ],
      [],
      [{ id: ID(12), action: { type: 'held.sendNow', conversationId: ID(2) }, label: { text: 'Now' } }],
    ],
  })
  const rows = buttonRows('en', message)
  expect(rows.map((row) => row.map((item) => String(item.text)))).toEqual([['Allow it', 'This action no longer applies'], ['Now']])
  expect(rows.map((row) => row.map((item) => item.button.id))).toEqual([[ID(10), ID(11)], [ID(12)]])
})

test('a toggle button is on only when its option is selected in the question block of the message', () => {
  const askId = ID(7)
  const message = card({
    blocks: [
      {
        type: 'question',
        askId,
        index: 0,
        question: 'Q',
        header: '',
        options: [{ label: 'A' }, { label: 'B' }],
        multiSelect: true,
        preview: '',
        selected: [1],
      },
    ],
    actions: [
      [
        { id: ID(20), action: { type: 'question.toggle', askId, index: 0, option: 0 }, label: { text: 'A' } },
        { id: ID(21), action: { type: 'question.toggle', askId, index: 0, option: 1 }, label: { text: 'B' } },
        { id: ID(22), action: { type: 'question.submit', askId, index: 0 }, label: { text: 'Go' } },
      ],
    ],
  })
  expect(buttonRows('en', message)[0]?.map((item) => item.on)).toEqual([false, true, false])
})
