import { afterEach, expect, test } from 'bun:test'
import { t } from '@scherff/sdk'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs, reply, ulid } from '../support/mirror-rig'
import { anyKey, inboundRig, owner, sentText, tap } from '../support/inbound-rig'
import type { InboundRig } from '../support/inbound-rig'

afterEach(cleanMirrorRigs)

const id = (rig: InboundRig): string => rig.conversation.id

test.each([
  ['/kapat', { type: 'session.close', confirm: false }],
  ['/close', { type: 'session.close', confirm: false }],
  ['/kapat@ScherffBot', { type: 'session.close', confirm: false }],
  ['/ajanlar', { type: 'session.subagents' }],
  ['/agents@ScherffBot', { type: 'session.subagents' }],
  ['/ekran', { type: 'session.terminal', screen: true }],
  ['/screen', { type: 'session.terminal', screen: true }],
  ['/screen@ScherffBot', { type: 'session.terminal', screen: true }],
])('%s performs its action without reaching the session as text', async (line, action) => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: line }))
  expect(rig.core.sent as unknown[]).toEqual([{ type: 'perform', action: { ...action, conversationId: id(rig) } }])
})

test('a command refusal is shown in the topic', async () => {
  const rig = await inboundRig()
  rig.core.reply = () => ({ ok: false, code: 'terminal_no_pane' })
  await rig.send(owner(rig.thread, { text: '/screen' }))
  expect(sentText(rig)).toEqual([t('en', 'terminal_no_pane')])
})

test('a command typed in the control topic is not a session command', async () => {
  const rig = await inboundRig(1, { kind: 'control' })
  await rig.send(owner(rig.thread, { text: '/close' }))
  expect(rig.core.sent).toEqual([{ type: 'userMessage', clientKey: anyKey, conversationId: id(rig), text: '/close' }])
})

test('a bang line asks for confirmation and runs only after the tap', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '! ls -la <dir>' }))
  expect(rig.core.sent).toEqual([])
  const card = rig.bot.of('sendMessage')[0]
  expect(String(card?.params.text)).toContain('<pre>! ls -la &lt;dir&gt;</pre>')
  const buttons = (card?.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0] ?? []
  expect(buttons.map((b) => b.callback_data.slice(-2))).toEqual([':y', ':n'])
  expect(buttons.every((b) => new TextEncoder().encode(b.callback_data).length <= 64)).toBe(true)
  await rig.send(tap(buttons[0]?.callback_data ?? '', { message_id: 1001 }))
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), run: '! ls -la <dir>' } }])
  expect(rig.bot.of('deleteMessage')[0]?.params.message_id).toBe(1001)
})

test('a greater-than line is typed raw after the tap', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '>  hello world ' }))
  const data =
    (rig.bot.of('sendMessage')[0]?.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]?.[0]?.callback_data ?? ''
  await rig.send(tap(data, { message_id: 1001 }))
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), typed: 'hello world' } }])
})

test('cancelling restores the chat: the card is edited without buttons and nothing is typed', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '> hello' }))
  const data =
    (rig.bot.of('sendMessage')[0]?.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]?.[1]?.callback_data ?? ''
  await rig.send(tap(data, { message_id: 1001 }))
  expect(rig.core.sent).toEqual([])
  const edit = rig.bot.of('editMessageText')[0]
  expect(edit?.params.message_id).toBe(1001)
  expect(String(edit?.params.text)).toContain(t('en', 'terminal_cancelled', { text: '' }).trim())
  expect(edit?.params.reply_markup).toEqual({ inline_keyboard: [] })
  await rig.send(tap(data, { message_id: 1001 }))
  expect(rig.core.sent).toEqual([])
})

test('a confirmation can be used once', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '! ls' }))
  const data =
    (rig.bot.of('sendMessage')[0]?.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]?.[0]?.callback_data ?? ''
  await rig.send(tap(data, { message_id: 1001 }))
  await rig.send(tap(data, { message_id: 1001 }))
  expect(rig.core.sent).toHaveLength(1)
})

test('a multi-line or empty terminal line is refused and no card is made', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '! ls\nrm x' }))
  await rig.send(owner(rig.thread, { text: '>' }))
  await rig.send(owner(rig.thread, { text: '!ls\u202e; rm x' }))
  expect(sentText(rig)).toEqual([t('en', 'terminal_one_line'), t('en', 'terminal_one_line'), t('en', 'terminal_one_line')])
  expect(rig.bot.of('sendMessage').every((call) => call.params.reply_markup === undefined)).toBe(true)
})

test('the echo of a long line is clipped to 500 characters but the typed line is whole', async () => {
  const rig = await inboundRig()
  const line = `! ${'x'.repeat(700)}`
  await rig.send(owner(rig.thread, { text: line }))
  const card = String(rig.bot.of('sendMessage')[0]?.params.text)
  expect(card.match(/x/g)?.length).toBeLessThanOrEqual(500)
  const data =
    (rig.bot.of('sendMessage')[0]?.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]?.[0]?.callback_data ?? ''
  await rig.send(tap(data, { message_id: 1001 }))
  expect(rig.core.sent[0]).toMatchObject({ action: { run: line } })
})

test('a terminal refusal on the confirmation is a toast, not a chat message', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '! ls' }))
  const data =
    (rig.bot.of('sendMessage')[0]?.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]?.[0]?.callback_data ?? ''
  rig.core.reply = () => ({ ok: false, code: 'terminal_busy' })
  await rig.send(tap(data, { message_id: 1001 }))
  expect(rig.bot.of('answerCallbackQuery').at(-1)?.params.text).toBe(t('en', 'terminal_busy'))
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})

const screenMarkup = (rig: InboundRig): Record<string, unknown> => ({
  reply_markup: { inline_keyboard: [[{ text: '↑', callback_data: `t:${id(rig)}:Up` }]] },
})

test('a reply to a screen message types the text without Enter', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: 'yes please', reply_to_message: { message_id: 777, ...screenMarkup(rig) } }))
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), typed: 'yes please' } }])
})

test('a mirrored screen message carries the key row and a reply to it types even without the markup', async () => {
  const rig = await inboundRig()
  rig.core.emit({ type: 'message.created', message: reply(10, rig.conversation, [{ type: 'screen', text: 'prompt> ready' }]) })
  await waitFor(() => rig.bot.of('sendMessage').length === 1, 'screen sent')
  const rows = (rig.bot.of('sendMessage')[0]?.params.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard
  expect(rows[0]?.map((b) => b.callback_data)).toEqual(['Up', 'Down', 'Enter', 'Escape', 'Tab', 'BSpace'].map((key) => `t:${id(rig)}:${key}`))
  expect(rows[1]?.map((b) => b.callback_data)).toEqual([`t:${id(rig)}:r`])
  await rig.send(owner(rig.thread, { text: 'typed answer', reply_to_message: { message_id: 1001 } }))
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), typed: 'typed answer', screen: true, replaceMessageId: ulid(10) } },
  ])
})

test('a key tap sends the key and asks for a fresh screen; refresh only asks for the screen', async () => {
  const rig = await inboundRig()
  await rig.send(tap(`t:${id(rig)}:Down`))
  await rig.send(tap(`t:${id(rig)}:r`))
  await rig.send(tap(`t:${id(rig)}:Bogus`))
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), keys: ['Down'], screen: true } },
    { type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), screen: true } },
  ])
  expect(rig.bot.of('answerCallbackQuery')).toHaveLength(3)
})

test('a key tap and refresh on a mirrored screen message ask core to replace that same message', async () => {
  const rig = await inboundRig()
  rig.core.emit({ type: 'message.created', message: reply(10, rig.conversation, [{ type: 'screen', text: 'prompt> ready' }]) })
  await waitFor(() => rig.bot.of('sendMessage').length === 1, 'screen sent')
  await rig.send(tap(`t:${id(rig)}:Down`, { message_id: 1001 }))
  await rig.send(tap(`t:${id(rig)}:r`, { message_id: 1001 }))
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), keys: ['Down'], screen: true, replaceMessageId: ulid(10) } },
    { type: 'perform', action: { type: 'session.terminal', conversationId: id(rig), screen: true, replaceMessageId: ulid(10) } },
  ])
})

test('a screen message updated by core is edited in place with no new message', async () => {
  const rig = await inboundRig()
  const first = reply(10, rig.conversation, [{ type: 'screen', text: 'prompt> ready' }])
  rig.core.emit({ type: 'message.created', message: first })
  await waitFor(() => rig.bot.of('sendMessage').length === 1, 'screen sent')
  rig.core.emit({ type: 'message.updated', message: { ...first, blocks: [{ type: 'screen', text: 'prompt> next' }] } })
  await waitFor(() => rig.bot.of('editMessageText').length === 1, 'screen edited')
  expect(String(rig.bot.of('editMessageText')[0]?.params.text)).toContain('prompt&gt; next')
  expect(rig.bot.of('editMessageText')[0]?.params.message_id).toBe(1001)
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})

test('an unanswered confirmation older than an hour is dropped when the next one is asked', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { text: '! old' }))
  expect(rig.core.rigged.store.size).toBeGreaterThan(0)
  const before = [...rig.core.rigged.store.keys()].filter((key) => key.startsWith('confirm:'))
  rig.clock.now += 61 * 60 * 1000
  await rig.send(owner(rig.thread, { text: '! new' }))
  const after = [...rig.core.rigged.store.keys()].filter((key) => key.startsWith('confirm:'))
  expect(after).toHaveLength(1)
  expect(after).not.toEqual(before)
})
