import { afterEach, expect, test } from 'bun:test'
import { rejection } from '@scherff/sdk/testing'
import { createBotApi } from '../src/bot/api'
import type { BotApi } from '../src/bot/api'
import { TelegramError, classify } from '../src/bot/errors'
import { FAKE_TOKEN, fakeBot } from './support/fake-bot'
import type { FakeBot } from './support/fake-bot'

const open: FakeBot[] = []
const slept: number[] = []

function setup(): { bot: FakeBot; api: BotApi } {
  const bot = fakeBot()
  open.push(bot)
  const api = createBotApi({
    token: bot.token,
    apiBase: bot.url,
    sleep: (ms) => {
      slept.push(ms)
      return Promise.resolve()
    },
  })
  return { bot, api }
}

afterEach(async () => {
  slept.length = 0
  for (const bot of open.splice(0)) await bot.stop()
})

const tooMany = (retryAfter: number) => ({ status: 429, description: 'Too Many Requests: retry after ' + String(retryAfter), retryAfter })

test('sendMessage posts html with thread, silence, buttons and no preview option by default', async () => {
  const { bot, api } = setup()
  const id = await api.sendMessage({
    chatId: -100,
    threadId: 7,
    text: '<b>x</b>',
    silent: true,
    keyboard: [
      [
        { text: 'A', data: 'q:1' },
        { text: 'B', url: 'https://example.test/' },
      ],
    ],
  })
  expect(id).toBe(1001)
  expect(bot.calls[0]?.params).toEqual({
    chat_id: -100,
    text: '<b>x</b>',
    parse_mode: 'HTML',
    message_thread_id: 7,
    disable_notification: true,
    reply_markup: {
      inline_keyboard: [
        [
          { text: 'A', callback_data: 'q:1' },
          { text: 'B', url: 'https://example.test/' },
        ],
      ],
    },
  })
  await api.sendMessage({ chatId: -100, text: 'plain', noPreview: true })
  expect(bot.calls[1]?.params.link_preview_options).toEqual({ is_disabled: true })
  expect(bot.calls[1]?.params.disable_notification).toBe(false)
})

test('editMessageText keeps, clears or leaves the buttons', async () => {
  const { bot, api } = setup()
  await api.editMessageText({ chatId: 5, messageId: 3, text: 'a', keyboard: null })
  await api.editMessageText({ chatId: 5, messageId: 3, text: 'b' })
  await api.editMessageText({ chatId: 5, messageId: 3, text: 'c', keyboard: [[{ text: 'A', data: 'x' }]] })
  expect(bot.calls[0]?.params).toEqual({ chat_id: 5, message_id: 3, text: 'a', parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } })
  expect(bot.calls[1]?.params).toEqual({ chat_id: 5, message_id: 3, text: 'b', parse_mode: 'HTML' })
  expect(bot.calls[2]?.params.reply_markup).toEqual({ inline_keyboard: [[{ text: 'A', callback_data: 'x' }]] })
})

test('a 429 waits retry_after and retries once', async () => {
  const { bot, api } = setup()
  bot.script('sendMessage', tooMany(3))
  expect(await api.sendMessage({ chatId: 5, text: 'x' })).toBe(1001)
  expect(slept).toEqual([3000])
  expect(bot.of('sendMessage')).toHaveLength(2)
})

test('a second 429 is thrown as too_many with its retry_after', async () => {
  const { bot, api } = setup()
  bot.script('createForumTopic', tooMany(1), tooMany(2))
  const error = await rejection(api.createForumTopic(5, 't'))
  expect(error).toBeInstanceOf(TelegramError)
  expect(error).toMatchObject({ kind: 'too_many', status: 429, retryAfter: 2 })
  expect(bot.of('createForumTopic')).toHaveLength(2)
})

test('other failures are not retried and carry their status', async () => {
  const { bot, api } = setup()
  bot.script('sendMessage', { status: 400, description: 'Bad Request: chat not found' })
  const error = await rejection(api.sendMessage({ chatId: 5, text: 'x' }))
  expect(error).toMatchObject({ kind: 'other', status: 400 })
  expect(error.message).toContain('chat not found')
  expect(bot.of('sendMessage')).toHaveLength(1)
  expect(slept).toEqual([])
})

test('message is not modified is swallowed on edits', async () => {
  const { bot, api } = setup()
  bot.script('editMessageText', {
    status: 400,
    description: 'Bad Request: message is not modified: specified new message content and reply markup are exactly the same',
  })
  await api.editMessageText({ chatId: 5, messageId: 3, text: 'a' })
  expect(bot.of('editMessageText')).toHaveLength(1)
})

test('a message that is gone on edit is thrown as message_gone', async () => {
  const { bot, api } = setup()
  bot.script('editMessageText', { status: 400, description: 'Bad Request: message to edit not found' })
  expect(await rejection(api.editMessageText({ chatId: 5, messageId: 3, text: 'a' }))).toMatchObject({ kind: 'message_gone' })
})

test('message to delete not found and cannot be deleted are swallowed, other delete errors are not', async () => {
  const { bot, api } = setup()
  bot.script(
    'deleteMessage',
    { status: 400, description: 'Bad Request: message to delete not found' },
    { status: 400, description: "Bad Request: message can't be deleted" },
    { status: 400, description: 'Bad Request: chat not found' },
  )
  await api.deleteMessage(5, 11)
  await api.deleteMessage(5, 12)
  expect(await rejection(api.deleteMessage(5, 13))).toMatchObject({ kind: 'other' })
  expect(bot.of('deleteMessage').map((call) => call.params)).toEqual([
    { chat_id: 5, message_id: 11 },
    { chat_id: 5, message_id: 12 },
    { chat_id: 5, message_id: 13 },
  ])
})

test('topic renames and closes swallow topic_not_modified', async () => {
  const { bot, api } = setup()
  bot.script('editForumTopic', { status: 400, description: 'Bad Request: TOPIC_NOT_MODIFIED' })
  bot.script('closeForumTopic', { status: 400, description: 'Bad Request: TOPIC_NOT_MODIFIED' })
  await api.editForumTopic(5, 9, 'same')
  await api.closeForumTopic(5, 9)
  expect(bot.calls.map((call) => call.method)).toEqual(['editForumTopic', 'closeForumTopic'])
})

test('topic-gone descriptions classify as topic_gone', () => {
  const texts = ['Bad Request: message thread not found', 'Bad Request: TOPIC_ID_INVALID', 'Bad Request: TOPIC_DELETED', 'Bad Request: thread not found']
  for (const text of texts) expect(classify(400, text)).toBe('topic_gone')
  expect(classify(400, 'Bad Request: message to edit not found')).toBe('message_gone')
  expect(classify(400, 'Bad Request: message is not modified')).toBe('not_modified')
  expect(classify(400, 'Bad Request: message to delete not found')).toBe('undeletable')
  expect(classify(429, 'Too Many Requests')).toBe('too_many')
  expect(classify(403, 'Forbidden: bot was kicked')).toBe('other')
  expect(classify(500, 'message thread not found')).toBe('other')
})

test('createForumTopic clips the title to 128 characters and returns the thread id', async () => {
  const { bot, api } = setup()
  expect(await api.createForumTopic(5, 'x'.repeat(200))).toBe(501)
  expect(bot.calls[0]?.params).toEqual({ chat_id: 5, name: 'x'.repeat(128) })
  await api.editForumTopic(5, 501, 'y'.repeat(200))
  expect(String(bot.calls[1]?.params.name)).toHaveLength(128)
})

test('pinChatMessage is silent and answerCallbackQuery carries optional text', async () => {
  const { bot, api } = setup()
  await api.pinChatMessage(5, 9)
  await api.answerCallbackQuery('cb1')
  await api.answerCallbackQuery('cb2', 'stale')
  expect(bot.calls.map((call) => call.params)).toEqual([
    { chat_id: 5, message_id: 9, disable_notification: true },
    { callback_query_id: 'cb1' },
    { callback_query_id: 'cb2', text: 'stale' },
  ])
})

test('sendDocument and sendPhoto upload the bytes with thread, caption and silence', async () => {
  const { bot, api } = setup()
  const bytes = new Uint8Array([1, 2, 3])
  const first = await api.sendDocument({ chatId: 5, threadId: 7, name: 'Bash-output.txt', bytes, caption: '<b>c</b>', silent: true })
  const second = await api.sendPhoto({ chatId: 5, name: 'a.png', bytes })
  expect([first, second]).toEqual([1001, 1002])
  expect(bot.calls[0]?.params).toEqual({ chat_id: '5', message_thread_id: '7', caption: '<b>c</b>', parse_mode: 'HTML', disable_notification: 'true' })
  expect(bot.calls[0]?.files).toEqual([{ field: 'document', name: 'Bash-output.txt', bytes }])
  expect(bot.calls[1]?.files).toEqual([{ field: 'photo', name: 'a.png', bytes }])
  expect(bot.calls[1]?.params.parse_mode).toBeUndefined()
})

test('a rejected photo upload is thrown so the caller can fall back to a document', async () => {
  const { bot, api } = setup()
  bot.script('sendPhoto', { status: 400, description: 'Bad Request: PHOTO_INVALID_DIMENSIONS' })
  expect(await rejection(api.sendPhoto({ chatId: 5, name: 'a.png', bytes: new Uint8Array([1]) }))).toMatchObject({ status: 400 })
})

test('getFile and download fetch the bytes from the file endpoint', async () => {
  const { bot, api } = setup()
  bot.file('docs/f1', new Uint8Array([9, 8, 7]))
  const file = await api.getFile('f1')
  expect(file).toEqual({ filePath: 'docs/f1', size: 3 })
  expect(await api.download('docs/f1')).toEqual(new Uint8Array([9, 8, 7]))
  const error = await rejection(api.download('docs/missing'))
  expect(error).toMatchObject({ status: 404 })
  expect(error.message).toContain('download failed (404)')
})

test('getUpdates sends offset, timeout and allowed updates and parses the updates', async () => {
  const { bot, api } = setup()
  bot.push({ message: { text: 'hi' } })
  const updates = await api.getUpdates({ offset: 5, timeoutSeconds: 1, allowedUpdates: ['message'] })
  expect(updates.map((update) => update.update_id)).toEqual([101])
  expect(bot.calls[0]?.params).toEqual({ offset: 5, timeout: 1, allowed_updates: ['message'] })
})

test('an answer that is not a Telegram envelope is an error, not a crash', async () => {
  const { bot, api } = setup()
  bot.script('sendMessage', { result: { no_id: true } })
  expect(await rejection(api.sendMessage({ chatId: 5, text: 'x' }))).toBeInstanceOf(TelegramError)
})

test('the token never appears in an error message, whatever the failure', async () => {
  const { bot, api } = setup()
  bot.script('sendMessage', { status: 400, description: `Bad Request: bad ${FAKE_TOKEN} here` })
  const described = await rejection(api.sendMessage({ chatId: 5, text: 'x' }))
  expect(described.message).not.toContain(FAKE_TOKEN)
  expect(described.message).toContain('<token>')
  const dead = createBotApi({ token: FAKE_TOKEN, apiBase: 'http://127.0.0.1:1', sleep: () => Promise.resolve() })
  const refused = await rejection(dead.sendMessage({ chatId: 5, text: 'x' }))
  expect(refused).toBeInstanceOf(TelegramError)
  expect(refused.message).not.toContain(FAKE_TOKEN)
  expect(JSON.stringify(refused, Object.getOwnPropertyNames(refused))).not.toContain(FAKE_TOKEN)
})

test('a wrong token is a 401 other error', async () => {
  const bot = fakeBot()
  open.push(bot)
  const api = createBotApi({ token: '999999:BBFakeFakeFakeFakeFakeFakeFakeFakeFake', apiBase: bot.url })
  expect(await rejection(api.getFile('x'))).toMatchObject({ kind: 'other', status: 401 })
})

test('editReplyMarkup sends the keyboard and swallows not modified', async () => {
  const { bot, api } = setup()
  await api.editReplyMarkup(-100, 7, [[{ text: 'a', data: 'x' }]])
  expect(bot.of('editMessageReplyMarkup')[0]?.params).toMatchObject({
    chat_id: -100,
    message_id: 7,
    reply_markup: { inline_keyboard: [[{ text: 'a', callback_data: 'x' }]] },
  })
  bot.script('editMessageReplyMarkup', { status: 400, description: 'Bad Request: message is not modified' })
  await api.editReplyMarkup(-100, 7, [])
})
