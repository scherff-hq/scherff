import { expect, test } from 'bun:test'
import type { ActionButton, Block, Message } from '@scherff/sdk'
import { message, ulid } from '@scherff/sdk/testing'
import { renderMessage } from '../../src/render/message'
import type { RenderContext } from '../../src/render/blocks'

const ctx: RenderContext = { locale: 'tr', tableWidth: 36, now: 1000 }

function withBlocks(blocks: Block[], extra: Partial<Message> = {}): Message {
  return { ...message(1, ulid(99)), blocks, ...extra }
}

const button = (n: number, action: ActionButton['action'], text: string): ActionButton => ({ id: ulid(n), action, label: { text } })

test('blocks are packed into chunks joined by a blank line and silence follows notify', () => {
  const rendered = renderMessage(
    withBlocks([
      { type: 'markdown', text: 'one' },
      { type: 'notice', code: 'queued', params: { provider: 'Claude' } },
    ]),
    ctx,
  )
  expect(rendered.parts).toEqual(['one\n\n📥 Sıraya alındı; Claude çalışırken okuyacak'])
  expect(rendered.silent).toBe(true)
  expect(renderMessage(withBlocks([{ type: 'markdown', text: 'one' }], { notify: true }), ctx).silent).toBe(false)
})

test('a 10 000 character reply is three ordered chunks', () => {
  const text = Array.from({ length: 1700 }, (_, i) => `w${String(i).padStart(4, '0')}`)
    .join(' ')
    .slice(0, 10000)
  const rendered = renderMessage(withBlocks([{ type: 'markdown', text }]), ctx)
  expect(rendered.parts.length).toBe(3)
  for (const part of rendered.parts) expect(part.length).toBeLessThanOrEqual(4096)
})

test('file blocks are listed with their caption and add no text', () => {
  const rendered = renderMessage(withBlocks([{ type: 'file', fileId: ulid(5), name: 'a.txt', size: 3, mime: 'text/plain', caption: 'hi' }]), ctx)
  expect(rendered.parts).toEqual([])
  expect(rendered.files).toEqual([{ fileId: ulid(5), name: 'a.txt', size: 3, mime: 'text/plain', caption: 'hi' }])
})

test('buttons become rows of b:<actionId> callbacks with their labels', () => {
  const allow = button(7, { type: 'permission.verdict', permissionId: ulid(2), verdict: 'allow' }, '✅ İzin ver')
  const deny = button(8, { type: 'permission.verdict', permissionId: ulid(2), verdict: 'deny' }, '❌ Reddet')
  const rendered = renderMessage(withBlocks([], { actions: [[allow, deny]] }), ctx)
  expect(rendered.keyboard).toEqual([
    [
      { text: '✅ İzin ver', data: `b:${ulid(7)}` },
      { text: '❌ Reddet', data: `b:${ulid(8)}` },
    ],
  ])
})

test('labels from the catalog follow the locale', () => {
  const submit: ActionButton = { id: ulid(9), action: { type: 'question.submit', askId: ulid(1), index: 0 }, label: { code: 'button_submit' } }
  expect(renderMessage(withBlocks([], { actions: [[submit]] }), ctx).keyboard[0]?.[0]?.text).toBe('✅ Gönder')
  expect(renderMessage(withBlocks([], { actions: [[submit]] }), { ...ctx, locale: 'en' }).keyboard[0]?.[0]?.text).toBe('✅ Submit')
})

test('picked options of a multi select question get a check mark on their toggle button', () => {
  const askId = ulid(1)
  const block: Block = {
    type: 'question',
    askId,
    index: 1,
    question: 'Fruits?',
    options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
    multiSelect: true,
    preview: '',
    selected: [0, 2],
  }
  const toggles = [0, 1, 2].map((option) => [button(20 + option, { type: 'question.toggle', askId, index: 1, option }, ['A', 'B', 'C'][option] ?? '')])
  const submit = button(30, { type: 'question.submit', askId, index: 1 }, '✅ Gönder')
  const rendered = renderMessage(withBlocks([block], { actions: [...toggles, [submit]] }), ctx)
  expect(rendered.keyboard.flat().map((b) => b.text)).toEqual(['✓ A', 'B', '✓ C', '✅ Gönder'])
})

test('a single select question keeps plain labels', () => {
  const askId = ulid(1)
  const block: Block = { type: 'question', askId, index: 0, question: 'Q?', options: [{ label: 'A' }], multiSelect: false, preview: '', selected: [0] }
  const rendered = renderMessage(withBlocks([block], { actions: [[button(21, { type: 'question.pick', askId, index: 0, option: 0 }, 'A')]] }), ctx)
  expect(rendered.keyboard.flat().map((b) => b.text)).toEqual(['A'])
})

test('callback data of every action type stays within 64 bytes', () => {
  const id = ulid(40)
  const actions: ActionButton['action'][] = [
    { type: 'permission.verdict', permissionId: id, verdict: 'allow' },
    { type: 'question.pick', askId: id, index: 0, option: 0 },
    { type: 'question.toggle', askId: id, index: 0, option: 0 },
    { type: 'question.submit', askId: id, index: 0 },
    { type: 'held.delete', conversationId: id, entryId: id },
    { type: 'held.sendNow', conversationId: id },
    { type: 'session.resume', conversationId: id },
    { type: 'session.keepOpen', conversationId: id },
    { type: 'session.compact', conversationId: id },
    { type: 'session.close', conversationId: id, confirm: true },
    { type: 'session.subagents', conversationId: id },
  ]
  const rows = actions.map((action) => [button(41, action, 'x')])
  for (const row of renderMessage(withBlocks([], { actions: rows }), ctx).keyboard) {
    for (const b of row) expect(Buffer.byteLength('data' in b ? b.data : '')).toBeLessThanOrEqual(64)
  }
})

test('an action id that would break the 64 byte limit is refused', () => {
  const long: ActionButton = { id: 'x'.repeat(80), action: { type: 'held.sendNow', conversationId: ulid(1) }, label: { text: 'x' } }
  expect(() => renderMessage(withBlocks([], { actions: [[long]] }), ctx)).toThrow('64')
})

test('button text from user data is not html escaped, the keyboard is plain text', () => {
  const action = button(50, { type: 'held.sendNow', conversationId: ulid(1) }, 'a < b')
  expect(renderMessage(withBlocks([], { actions: [[action]] }), ctx).keyboard[0]?.[0]?.text).toBe('a < b')
})

test('a permission option button keeps a short callback however long the option name is', () => {
  const name = 'Allow this once and never ask again for anything in this workspace '.repeat(2)
  const choose: ActionButton = {
    id: ulid(10),
    action: { type: 'permission.choose', permissionId: ulid(2), optionId: 'proceed_always_server_with_a_very_long_identifier' },
    label: { text: name },
  }
  const rendered = renderMessage(withBlocks([], { actions: [[choose]] }), ctx)
  expect(rendered.keyboard[0]?.[0]).toEqual({ text: name, data: `b:${ulid(10)}` })
  expect(new TextEncoder().encode(`b:${ulid(10)}`).length).toBeLessThanOrEqual(64)
  expect(rendered.keyboard[0]?.[0]?.text).toBe(name)
})
