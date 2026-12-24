import { afterEach, expect, test } from 'bun:test'
import type { Conversation } from '@scherff/sdk/browser'
import { authorName, headInfo, isServerChat, performFor, pluginTitle, serverChatOf, setUiLocale } from '../src'
import { applyBoot, createState } from '../src/state'
import { bootPayload, conversation, message, ulid } from './support'

afterEach(() => {
  setUiLocale('en')
})

const chat = (n: number, extra: Partial<Conversation> = {}) => conversation(n, { kind: 'plugin', plugin: 'chat', title: `Chat ${String(n)}`, ...extra })

function booted(conversations: Conversation[], answering = false, model = 'm-1') {
  const state = createState()
  const panel = {
    connections: [
      {
        id: 'c1',
        label: 'Key',
        kind: 'anthropic',
        models: [
          { id: 'm-1', label: 'Model One' },
          { id: 'm-2', label: '' },
        ],
      },
    ],
    conversations: conversations.map((item) => ({ conversationId: item.id, connectionId: 'c1', model, answering })),
  }
  applyBoot(state, bootPayload({ conversations, dashboard: { mode: 'desk', mirror: 'text', sessions: [], machines: [], quota: {}, chat: panel } as never }))
  return state
}

const answer = (plugin: string, conversationId: string) => message(9, conversationId, { author: { kind: 'plugin', plugin } })

test('only an open conversation of the chat plugin that the hub lists is a server chat', () => {
  const state = booted([chat(1), chat(2, { status: 'closed' }), conversation(3), conversation(4, { kind: 'plugin', plugin: 'alpha' })])
  expect([1, 2, 3, 4].map((n) => serverChatOf(state, ulid(n)) !== undefined)).toEqual([true, false, false, false])
  expect(isServerChat(state.conversations.get(ulid(2)))).toBe(true)
  state.dashboard = undefined
  expect(serverChatOf(state, ulid(1))).toBeUndefined()
})

test('the chat plugin group has its own title in both languages and other plugins keep their names', () => {
  expect([String(pluginTitle('chat')), String(pluginTitle('alpha'))]).toEqual(['Server chats', 'alpha'])
  setUiLocale('tr')
  expect(String(pluginTitle('chat'))).toBe('Sunucu sohbetleri')
})

test('an answer is signed as the server, because it may come from an earlier model of the chat', () => {
  expect(String(authorName(answer('chat', ulid(1))))).toBe('Server')
  expect(String(authorName(answer('alpha', ulid(1))))).toBe('alpha')
  expect(authorName(message(1, ulid(1)))).toBeUndefined()
})

test('the header of a chat names the model and shows that it is answering like a working session', () => {
  const idle = booted([chat(1)])
  expect(headInfo(idle, idle.conversations.get(ulid(1)) ?? chat(1))).toEqual({ sub: 'Model One', live: false })
  const busy = booted([chat(1)], true, 'gone')
  expect(headInfo(busy, busy.conversations.get(ulid(1)) ?? chat(1))).toEqual({ sub: 'working · gone', live: true })
})

test('performFor hands back the new conversation and shows a refusal', async () => {
  const toasts: string[] = []
  const state = createState()
  const results = [
    { ok: true, conversationId: ulid(5) },
    { ok: false, code: 'connection_unknown' },
  ]
  const sent: unknown[] = []
  const api = {
    intent: (request: unknown) => {
      sent.push(request)
      return Promise.resolve(results.shift())
    },
  }
  const env = { state, api: api as never, toast: (text: string) => void toasts.push(text) }
  const action = { type: 'plugin.action' as const, plugin: 'chat', kind: 'start', payload: { connectionId: 'c1', model: 'm-1' } }
  expect(await performFor(env, action, 'f1')).toEqual({ conversationId: ulid(5) })
  expect(sent[0]).toEqual({ type: 'perform', action, folderId: 'f1' })
  expect(await performFor(env, action)).toBeUndefined()
  expect(toasts).toHaveLength(1)
})
