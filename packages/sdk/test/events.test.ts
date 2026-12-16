import { describe, expect, test } from 'bun:test'
import {
  coreEventSchema,
  intentResultSchema,
  intentSchema,
  ULID_PATTERN,
  type CoreEvent,
  type Conversation,
  type DashboardState,
  type Intent,
  type Message,
} from '../src/index'
import { ID, ID2 } from './support'

const conversation: Conversation = {
  id: ID,
  kind: 'session',
  title: 'demo',
  status: 'open',
  machineId: 'laptop',
  cwd: '/w',
  sessionId: 's1',
  provider: 'claude',
  createdAt: 1,
  updatedAt: 2,
}

const message: Message = {
  id: ID2,
  conversationId: ID,
  author: { kind: 'session' },
  blocks: [{ type: 'markdown', text: 'hi' }],
  actions: [[{ id: ID, action: { type: 'session.resume', conversationId: ID }, label: { text: 'Resume' } }]],
  notify: true,
  createdAt: 3,
}

const state: DashboardState = {
  mode: 'desk',
  mirror: 'text',
  sessions: [],
  machines: [],
  quota: { claude: { level: 'ok', max: 90 } },
  plugins: [],
  jobs: [],
  alarms: [],
}

const events: CoreEvent[] = [
  { type: 'conversation.opened', seq: 1, at: 1, conversation },
  { type: 'conversation.updated', seq: 2, at: 1, conversation },
  { type: 'conversation.closed', seq: 3, at: 1, conversation },
  { type: 'message.created', seq: 4, at: 1, message },
  { type: 'message.updated', seq: 5, at: 1, message },
  { type: 'message.deleted', seq: 6, at: 1, id: ID2, conversationId: ID },
  { type: 'dashboard.updated', seq: 7, at: 1, state },
  { type: 'term.data', seq: 8, at: 1, streamId: ID, data: 'x' },
  { type: 'term.reset', seq: 9, at: 1, streamId: ID, view: { cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: '' } },
  { type: 'term.end', seq: 10, at: 1, streamId: ID },
  { type: 'resync', seq: 11, at: 1 },
  { type: 'conversation.reopened', seq: 12, at: 1, conversation },
  { type: 'session.launched', seq: 13, at: 1, ref: 'r1', conversationId: ID },
  { type: 'session.launched', seq: 14, at: 1, ref: 'r2' },
]

describe('core events', () => {
  for (const event of events) {
    test(`${event.type} round-trips`, () => {
      expect(coreEventSchema.parse(JSON.parse(JSON.stringify(event)))).toEqual(event)
    })
  }

  test('an event without a seq is rejected', () => {
    expect(coreEventSchema.safeParse({ type: 'resync', at: 1 }).success).toBe(false)
  })

  test('an unknown event type is rejected', () => {
    expect(coreEventSchema.safeParse({ type: 'message.exploded', seq: 1, at: 1 }).success).toBe(false)
  })

  test('a conversation kind outside the three is rejected', () => {
    const bad = { type: 'conversation.opened', seq: 1, at: 1, conversation: { ...conversation, kind: 'topic' } }
    expect(coreEventSchema.safeParse(bad).success).toBe(false)
  })

  test('a plugin author carries its plugin name', () => {
    const bad = { ...message, author: { kind: 'plugin' } }
    expect(coreEventSchema.safeParse({ type: 'message.created', seq: 1, at: 1, message: bad }).success).toBe(false)
  })
})

describe('intents', () => {
  test('every intent round-trips', () => {
    const intents: Intent[] = [
      { type: 'userMessage', conversationId: ID, text: 'hi', replyTo: ID2 },
      { type: 'userEdit', messageId: ID, text: 'hi' },
      { type: 'invokeAction', actionId: ID },
      { type: 'perform', action: { type: 'session.resume', conversationId: ID } },
      { type: 'uploadFile', conversationId: ID, name: 'a.png', bytes: new Uint8Array([1, 2]), caption: 'c', image: true },
      { type: 'readMark', conversationId: ID, messageId: ID2 },
      { type: 'readMarkMany', marks: [{ conversationId: ID, messageId: ID2 }] },
    ]
    for (const intent of intents) expect(intentSchema.parse(intent)).toEqual(intent)
  })

  test('a non-ULID reference is rejected', () => {
    expect(intentSchema.safeParse({ type: 'invokeAction', actionId: 'x' }).success).toBe(false)
  })
})

describe('intent results', () => {
  test('a refusal carries a notice code and optional params, an unknown code is rejected', () => {
    expect(intentResultSchema.parse({ ok: true })).toEqual({ ok: true })
    expect(intentResultSchema.parse({ ok: false, code: 'file_too_large', params: { max: 5 } })).toEqual({
      ok: false,
      code: 'file_too_large',
      params: { max: 5 },
    })
    expect(intentResultSchema.parse({ ok: false, code: 'queued' })).toEqual({ ok: false, code: 'queued' })
    expect(intentResultSchema.safeParse({ ok: false, code: 'nope' }).success).toBe(false)
  })
})

describe('ulid pattern', () => {
  test('accepts 26 Crockford characters and nothing else', () => {
    expect(ULID_PATTERN.test(ID)).toBe(true)
    expect(ULID_PATTERN.test(ID.toLowerCase())).toBe(false)
    expect(ULID_PATTERN.test(ID.slice(1))).toBe(false)
    expect(ULID_PATTERN.test('01HZX3J6V9Q2W8E4R5T7Y0ABCU')).toBe(false)
  })
})
