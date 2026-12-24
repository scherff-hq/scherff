import { expect, test } from 'bun:test'
import { CHAT_PLUGIN, chatPanelSchema, dashboardStateSchema, intentResultSchema, isFinishedChatAnswer, isUnfinishedChatAnswer, t } from '../src/index'
import type { Message } from '../src/index'

const ID = '01J00000000000000000000000'

const message = (author: Message['author'], notify: boolean): Message => ({
  id: ID,
  conversationId: ID,
  author,
  blocks: [],
  actions: [],
  notify,
  createdAt: 1,
})

const state = { mode: 'desk', mirror: 'summary', sessions: [], machines: [], quota: {} }

test('the dashboard keeps the chat panel and stays valid without one', () => {
  const chat = {
    connections: [{ id: 'abcd1234', label: 'Work', kind: 'anthropic', models: [{ id: 'm', label: 'M', context: 10 }], error: 'connection_unreachable' }],
    conversations: [{ conversationId: ID, connectionId: 'abcd1234', model: 'm', answering: true }],
  }
  expect(chatPanelSchema.parse(chat)).toEqual(chat)
  expect(dashboardStateSchema.parse({ ...state, chat }).chat).toEqual(chat)
  expect(dashboardStateSchema.parse(state).chat).toBeUndefined()
})

test('an action result can name the conversation it opened', () => {
  expect(intentResultSchema.parse({ ok: true, conversationId: ID })).toEqual({ ok: true, conversationId: ID })
})

test('only answers of the built-in chat are told apart by whether they are finished', () => {
  const chat = { kind: 'plugin', plugin: CHAT_PLUGIN } as const
  expect(isUnfinishedChatAnswer(message(chat, false))).toBe(true)
  expect(isUnfinishedChatAnswer(message(chat, true))).toBe(false)
  expect(isFinishedChatAnswer(message(chat, true))).toBe(true)
  for (const author of [{ kind: 'plugin', plugin: 'other' }, { kind: 'system' }] as const) {
    expect(isUnfinishedChatAnswer(message(author, false))).toBe(false)
    expect(isFinishedChatAnswer(message(author, true))).toBe(false)
  }
})

test('the chat texts exist in both languages', () => {
  expect(t('en', 'chat_interrupted')).toContain('interrupted')
  expect(t('tr', 'chat_interrupted')).toContain('yarıda')
  expect(t('en', 'chat_file_unsupported', { name: 'a.zip' })).toContain('a.zip')
})
