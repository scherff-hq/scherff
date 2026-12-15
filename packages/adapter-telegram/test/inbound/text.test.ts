import { afterEach, expect, test } from 'bun:test'
import { refusalText } from '@scherff/sdk'
import { ulid } from '@scherff/sdk/testing'
import { ui } from '../../src/i18n/ui'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs, text, threaded } from '../support/mirror-rig'
import { anyKey, coreMessage, edited, inboundRig, owner, sentText } from '../support/inbound-rig'

afterEach(cleanMirrorRigs)

test('owner text in a session topic reaches core once and its ref is stored', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { message_id: 41, text: 'hello there' }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: 'telegram:41', conversationId: rig.conversation.id, text: 'hello there' }])
  expect(await rig.core.ctx.refs.core('message', '41')).toBe(ulid(700))
  expect(rig.bot.of('sendMessage')).toHaveLength(0)
})

test('a refusal comes back as the catalog text in the same topic', async () => {
  const rig = await inboundRig()
  rig.core.reply = () => ({ ok: false, code: 'session_ended' })
  await rig.send(owner(rig.thread, { text: 'hello' }))
  expect(sentText(rig)).toEqual([refusalText('en', { ok: false, code: 'session_ended' })])
  expect(rig.bot.of('sendMessage')[0]?.params.message_thread_id).toBe(rig.thread)
})

test('text in General is ignored', async () => {
  const rig = await inboundRig()
  await rig.send(owner(undefined, { text: 'hello' }))
  await rig.send(owner(1, { text: 'hello' }))
  expect(rig.core.sent).toEqual([])
  expect(rig.bot.of('sendMessage')).toHaveLength(0)
})

test('text in a topic no conversation owns is answered once with a notice in that topic and never reaches core', async () => {
  const rig = await inboundRig()
  await rig.send(owner(999, { text: 'hello' }))
  await rig.send(owner(999, { text: 'again' }))
  await rig.send(owner(999, { document: { file_id: 'f', file_unique_id: 'u' } }))
  expect(rig.core.sent).toEqual([])
  expect(sentText(rig)).toEqual([ui('en', 'topic.stale')])
  expect(rig.bot.of('sendMessage')[0]?.params.message_thread_id).toBe(999)
  await rig.send(owner(998, { text: 'other topic' }))
  expect(rig.bot.of('sendMessage')).toHaveLength(2)
})

test('the notice is not repeated after a restart', async () => {
  const rig = await inboundRig()
  await rig.send(owner(999, { text: 'hello' }))
  await rig.restart()
  await rig.send(owner(999, { text: 'hello' }))
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})

test('service messages, other senders and other chats in an unknown topic get no notice', async () => {
  const rig = await inboundRig()
  await rig.send(owner(999, { forum_topic_created: { name: 'x', icon_color: 1 } }))
  await rig.send(owner(999, { forum_topic_closed: {} }))
  await rig.send({ message: { message_id: 1, from: { id: 77 }, chat: { id: -100 }, message_thread_id: 999, text: 'hi' } })
  await rig.send({ message: { message_id: 2, from: { id: 1 }, chat: { id: -200 }, message_thread_id: 999, text: 'hi' } })
  expect(rig.bot.of('sendMessage')).toHaveLength(0)
})

test('a failed notice is retried on the next message and does not stop polling', async () => {
  const rig = await inboundRig()
  rig.bot.script('sendMessage', { status: 400, description: 'Bad Request: boom' })
  await rig.send(owner(999, { text: 'hello' }))
  await rig.send(owner(999, { text: 'hello' }))
  await rig.send(owner(999, { text: 'hello' }))
  expect(rig.bot.of('sendMessage')).toHaveLength(2)
})

test('forum service messages and pins are ignored without any reply', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { forum_topic_created: { name: 'x', icon_color: 1 } }))
  await rig.send(owner(rig.thread, { forum_topic_edited: { name: 'y' } }))
  await rig.send(owner(rig.thread, { forum_topic_closed: {} }))
  await rig.send(owner(rig.thread, { forum_topic_reopened: {} }))
  await rig.send(owner(rig.thread, { pinned_message: { message_id: 5, chat: { id: -100 }, date: 1 } }))
  expect(rig.core.sent).toEqual([])
  expect(rig.bot.of('sendMessage')).toHaveLength(0)
  expect(rig.bot.of('deleteMessage')).toHaveLength(0)
  expect(rig.bot.of('createForumTopic')).toHaveLength(0)
})

test('any other slash text is sent to the session as text', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '/compact' }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: '/compact' }])
})

test('an alarm command with arguments in a session topic is sent as userMessage', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '/alarm in 30m x' }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: '/alarm in 30m x' }])
})

test('an alarm command addressed to the bot in a session topic is sent as userMessage', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '/alarm@bot list' }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: '/alarm@bot list' }])
})

test('a bare alarm command in the control topic reaches userMessage and a consumed result deletes the Telegram message', async () => {
  const rig = await inboundRig(1, { kind: 'control' })
  rig.core.reply = () => ({ ok: false, code: 'alarm_bad_command', consumed: true })
  await rig.send(owner(rig.thread, { message_id: 61, text: '/alarm' }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: '/alarm' }])
  await waitFor(() => rig.bot.of('deleteMessage').length >= 1, 'alarm message deleted')
  expect(rig.bot.of('deleteMessage')[0]?.params).toMatchObject({ chat_id: -100, message_id: 61 })
})

test('text in the control topic goes to the control conversation', async () => {
  const rig = await inboundRig(1, { kind: 'control' })
  await rig.send(owner(rig.thread, { text: '4/abc-code' }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: '4/abc-code' }])
})

test('a core delete of an accepted owner message deletes the Telegram copy', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { message_id: 41, text: 'secret code' }))
  rig.core.emit({ type: 'message.deleted', id: ulid(700), conversationId: rig.conversation.id })
  await waitFor(() => rig.bot.of('deleteMessage').length === 1, 'deleted')
  expect(rig.bot.of('deleteMessage')[0]?.params.message_id).toBe(41)
})

const wiped = (rig: Awaited<ReturnType<typeof inboundRig>>, deletedAt: number | undefined) => {
  rig.core.reply = (intent) => {
    if (intent.type !== 'userMessage') return { ok: true }
    rig.core.messages.push(
      coreMessage(700, rig.conversation.id, {
        author: { kind: 'user' },
        origin: 'telegram',
        blocks: deletedAt === undefined ? [{ type: 'markdown', text: intent.text }] : [],
        ...(deletedAt === undefined ? {} : { deletedAt }),
      }),
    )
    return { ok: true, messageId: ulid(700) }
  }
}

test('control text that core wiped while handling it is deleted from Telegram even though its ref came later', async () => {
  const rig = await inboundRig(1, { kind: 'control' })
  wiped(rig, 5)
  await rig.send(owner(rig.thread, { message_id: 41, text: '4/0AeaYSHsecret' }))
  await waitFor(() => rig.bot.of('deleteMessage').length >= 1, 'code message deleted')
  expect(rig.bot.of('deleteMessage')[0]?.params).toMatchObject({ chat_id: -100, message_id: 41 })
  expect(await rig.core.ctx.refs.core('message', '41')).toBeUndefined()
})

test('control text that core wiped and then refused is deleted from Telegram too', async () => {
  const rig = await inboundRig(1, { kind: 'control' })
  wiped(rig, 5)
  const accepted = rig.core.reply
  rig.core.reply = (intent) => {
    accepted(intent)
    return { ok: false, code: 'internal' }
  }
  await rig.send(owner(rig.thread, { message_id: 44, text: '4/0AeaYSHsecret' }))
  await waitFor(() => rig.bot.of('deleteMessage').length >= 1, 'code message deleted')
  expect(rig.bot.of('deleteMessage')[0]?.params).toMatchObject({ chat_id: -100, message_id: 44 })
})

test('control text that core consumed without storing is deleted from Telegram, accepted or refused', async () => {
  for (const [id, result] of [
    [51, { ok: true, consumed: true }],
    [52, { ok: false, code: 'internal', consumed: true }],
  ] as const) {
    const rig = await inboundRig(1, { kind: 'control' })
    rig.core.reply = () => result
    await rig.send(owner(rig.thread, { message_id: id, text: '4/0AeaYSHsecret' }))
    await waitFor(() => rig.bot.of('deleteMessage').length >= 1, 'code message deleted')
    expect(rig.bot.of('deleteMessage')[0]?.params).toMatchObject({ chat_id: -100, message_id: id })
  }
})

test('control text that core kept stays in Telegram and its ref is stored', async () => {
  const rig = await inboundRig(1, { kind: 'control' })
  wiped(rig, undefined)
  await rig.send(owner(rig.thread, { message_id: 42, text: 'just a note' }))
  expect(rig.bot.of('deleteMessage')).toHaveLength(0)
  expect(await rig.core.ctx.refs.core('message', '42')).toBe(ulid(700))
})

test('session text is never looked up for a wipe', async () => {
  const rig = await inboundRig()
  let reads = 0
  const read = rig.core.ctx.messages.bind(rig.core.ctx)
  rig.core.ctx.messages = (...args) => {
    reads += 1
    return read(...args)
  }
  await rig.send(owner(rig.thread, { message_id: 43, text: 'hello' }))
  expect(reads).toBe(0)
})

const words = (count: number): string => Array.from({ length: count }, (_, i) => `w${String(i).padStart(4, '0')}`).join(' ')

test('a reply to any chunk of a multi-chunk bot message maps to its core message', async () => {
  const rig = await inboundRig()
  const long = text(10, rig.conversation, words(1700).slice(0, 10000))
  rig.core.emit({ type: 'message.created', message: long })
  await waitFor(() => rig.bot.of('sendMessage').length === 3, 'three chunks')
  await rig.send(owner(rig.thread, { text: 'about this', reply_to_message: { message_id: 1002 } }))
  expect(rig.core.sent.at(-1)).toEqual({
    type: 'userMessage',
    clientKey: anyKey,
    conversationId: rig.conversation.id,
    text: 'about this',
    replyTo: ulid(10),
  })
  await rig.send(owner(rig.thread, { text: 'and this', reply_to_message: { message_id: 1003 } }))
  expect(rig.core.sent.at(-1)).toMatchObject({ replyTo: ulid(10) })
})

test('a reply to the file of a bot message maps to its core message', async () => {
  const rig = await inboundRig()
  rig.core.files.set(ulid(50), { name: 'notes.txt', mime: 'text/plain', bytes: new TextEncoder().encode('hello') })
  const file = { ...text(10, rig.conversation, ''), blocks: [{ type: 'file' as const, fileId: ulid(50), name: 'notes.txt', size: 5, mime: 'text/plain' }] }
  rig.core.emit({ type: 'message.created', message: file })
  await waitFor(() => rig.bot.of('sendDocument').length === 1, 'file sent')
  await rig.send(owner(rig.thread, { text: 'about the file', reply_to_message: { message_id: 1001 } }))
  expect(rig.core.sent.at(-1)).toMatchObject({ replyTo: ulid(10) })
})

test('a reply to the owner own message maps through the stored ref', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { message_id: 41, text: 'first' }))
  await rig.send(owner(rig.thread, { text: 'second', reply_to_message: { message_id: 41 } }))
  expect(rig.core.sent.at(-1)).toMatchObject({ text: 'second', replyTo: ulid(700) })
})

test('the implicit reply to the topic anchor is not a reply', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: 'plain', reply_to_message: { message_id: rig.thread, forum_topic_created: { name: 'x' } } }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: 'plain' }])
})

test('a reply to a message core does not know sends no replyTo', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: 'plain', reply_to_message: { message_id: 31337 } }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: 'plain' }])
})

test('an edit of an accepted message goes to core as userEdit through the ref', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { message_id: 41, text: 'first' }))
  await rig.send(edited(rig.thread, 41, { text: 'second' }))
  expect(rig.core.sent.at(-1)).toEqual({ type: 'userEdit', messageId: ulid(700), text: 'second' })
})

test('an edit core refuses because the message was delivered shows the catalog text', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { message_id: 41, text: 'first' }))
  rig.core.reply = () => ({ ok: false, code: 'held_edit_gone' })
  await rig.send(edited(rig.thread, 41, { text: 'second' }))
  expect(sentText(rig)).toEqual([refusalText('en', { ok: false, code: 'held_edit_gone' })])
})

test('an edit of an unknown message or of a caption is ignored', async () => {
  const rig = await inboundRig()
  await rig.send(edited(rig.thread, 31337, { text: 'second' }))
  await rig.send(owner(rig.thread, { message_id: 41, text: 'first' }))
  await rig.send(edited(rig.thread, 41, { caption: 'only a caption' }))
  expect(rig.core.sent).toHaveLength(1)
})

test('each topic maps to its own conversation', async () => {
  const rig = await inboundRig()
  const other = await threaded(rig.core, 2)
  await rig.send(owner(602, { text: 'to two' }))
  expect(rig.core.sent.at(-1)).toMatchObject({ conversationId: other.id })
})

test('a reply to a chunk of a deleted bot message no longer maps', async () => {
  const rig = await inboundRig()
  const long = text(10, rig.conversation, words(1700).slice(0, 10000))
  rig.core.emit({ type: 'message.created', message: long })
  await waitFor(() => rig.bot.of('sendMessage').length === 3, 'three chunks')
  rig.core.emit({ type: 'message.deleted', id: ulid(10), conversationId: rig.conversation.id })
  await waitFor(() => rig.bot.of('deleteMessage').length === 3, 'chunks deleted')
  await rig.send(owner(rig.thread, { text: 'late', reply_to_message: { message_id: 1002 } }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: rig.conversation.id, text: 'late' }])
})
