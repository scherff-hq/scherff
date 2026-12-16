import { expect, test } from 'bun:test'
import { en } from '@scherff/client'
import { createState, loadDrafts } from '@scherff/client'
import type { Message } from '@scherff/sdk/browser'
import { installDom } from '../dom'
import { chatRig } from '../chat/support'
import { act, click, CONV, flush, input, intentsOf, key, message, tool, type, ulid } from './support'

function run(count: number, from = 1): Message[] {
  return Array.from({ length: count }, (_, i) => message(from + i, ulid(CONV), { createdAt: Date.UTC(2026, 11, 1, 8, 0, from + i) }))
}

test('reply sends replyTo and shows the quote; the quote jumps to the original', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV), { blocks: [{ type: 'markdown', text: 'original words' }] })] } })
  await rig.open(CONV)
  await tool(rig, ulid(1), 'tool-reply')
  expect(rig.view.getByTestId('ctx').textContent).toContain('original words')
  expect(rig.view.getByTestId('ctx').textContent).toContain(en['chat.replying'])
  type(rig, 'my answer')
  click(rig.view.getByTestId('composer-send'))
  await flush()
  expect(rig.intents().at(-1)?.body).toMatchObject({ type: 'userMessage', conversationId: ulid(CONV), text: 'my answer', replyTo: ulid(1) })
  expect(typeof (rig.intents().at(-1)?.body as { clientKey?: unknown }).clientKey).toBe('string')
  expect(input(rig).value).toBe('')
  expect(rig.view.queryByTestId('ctx')).toBeNull()
  rig.receive(message(2, ulid(CONV), { author: { kind: 'user' }, replyTo: ulid(1), blocks: [{ type: 'markdown', text: 'my answer' }] }))
  await flush()
  expect(rig.view.getByTestId('quote').textContent).toContain('original words')
})

test('only own messages can be edited and the edit goes as userEdit', async () => {
  const rig = chatRig({
    history: {
      1: [message(1, ulid(CONV)), message(2, ulid(CONV), { author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'draft text' }] })],
    },
  })
  await rig.open(CONV)
  for (const row of rig.view.getAllByTestId('message')) {
    act(() => {
      row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
  }
  await tool(rig, ulid(1), 'tool-reply')
  click(rig.view.getByTestId('ctx-cancel'))
  await tool(rig, ulid(2), 'tool-edit')
  expect(rig.view.queryAllByTestId('tool-edit').length).toBe(1)
  expect(input(rig).value).toBe('draft text')
  expect(rig.view.getByTestId('ctx').textContent).toContain(en['chat.editing'])
  type(rig, 'changed')
  key(rig, 'Enter')
  await flush()
  expect(rig.intents().at(-1)?.body).toEqual({ type: 'userEdit', messageId: ulid(2), text: 'changed' })
  expect(input(rig).value).toBe('')
})

test('cancelling an edit restores the draft', async () => {
  const rig = chatRig({ history: { 1: [message(2, ulid(CONV), { author: { kind: 'user' } })] } })
  await rig.open(CONV)
  type(rig, 'unsent thought')
  await tool(rig, ulid(2), 'tool-edit')
  expect(input(rig).value).not.toBe('unsent thought')
  click(rig.view.getByTestId('ctx-cancel'))
  expect(input(rig).value).toBe('unsent thought')
})

test('Shift+Enter does not send and an empty input sends nothing', async () => {
  const rig = chatRig({ history: { 1: run(1) } })
  await rig.open(CONV)
  rig.fake.calls.length = 0
  key(rig, 'Enter')
  type(rig, 'x')
  key(rig, 'Enter', { shiftKey: true })
  await flush()
  expect(rig.fake.calls.length).toBe(0)
  expect(input(rig).value).toBe('x')
})

test('Enter sends the text and an Enter during IME composition does not', async () => {
  const rig = chatRig({ history: { 1: run(1) } })
  await rig.open(CONV)
  type(rig, 'hello')
  act(() => {
    input(rig).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }))
  })
  await flush()
  expect(intentsOf(rig).filter((body) => body.type === 'userMessage').length).toBe(0)
  key(rig, 'Enter')
  await flush()
  expect(intentsOf(rig).find((body) => body.type === 'userMessage')).toMatchObject({ type: 'userMessage', text: 'hello' })
  expect(input(rig).value).toBe('')
})

test('drafts are kept per conversation and survive a reload', async () => {
  installDom()
  const rig = chatRig({ history: { 1: run(1) }, storage: window.localStorage })
  await rig.open(CONV)
  type(rig, 'half a thought')
  await rig.open(2)
  expect(input(rig).value).toBe('')
  await rig.open(CONV)
  expect(input(rig).value).toBe('half a thought')
  expect(window.localStorage.getItem(`scherff.draft.${ulid(CONV)}`)).toBe('half a thought')
  rig.view.unmount()
  const state = createState()
  loadDrafts(state, window.localStorage)
  expect(state.drafts.get(ulid(CONV))).toBe('half a thought')
  window.localStorage.clear()
})

test('an emptied draft is removed from storage and from the state', async () => {
  installDom()
  const rig = chatRig({ history: { 1: run(1) }, storage: window.localStorage })
  await rig.open(CONV)
  type(rig, 'x')
  expect(rig.state.drafts.get(ulid(CONV))).toBe('x')
  type(rig, '  ')
  expect(window.localStorage.getItem(`scherff.draft.${ulid(CONV)}`)).toBeNull()
  expect(rig.state.drafts.has(ulid(CONV))).toBe(false)
  window.localStorage.clear()
})
