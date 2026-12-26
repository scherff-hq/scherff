import { afterEach, expect, test } from 'bun:test'
import { conversation, ulid } from '@scherff/sdk/testing'
import type { ActionButton } from '@scherff/sdk'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs, mirrorRig, reply, text, threaded } from '../support/mirror-rig'

afterEach(cleanMirrorRigs)

const words = (count: number): string => Array.from({ length: count }, (_, i) => `w${String(i).padStart(4, '0')}`).join(' ')

test('a long reply arrives as ordered silent chunks and the ids are stored', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const m = text(10, c, words(1700).slice(0, 10000))
  core.emit({ type: 'message.created', message: m })
  await waitFor(() => bot.of('sendMessage').length === 3, 'three chunks')
  const sent = bot.of('sendMessage')
  expect(sent.map((call) => call.params.message_thread_id)).toEqual([601, 601, 601])
  expect(sent.every((call) => call.params.disable_notification === true)).toBe(true)
  const joined = sent.map((call) => String(call.params.text).replace(/<[^>]+>/g, '')).join(' ')
  expect(joined.indexOf('w0000')).toBeLessThan(joined.indexOf('w1500'))
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'event done')
  expect(await core.ctx.refs.external('message', m.id)).toBe('1001,1002,1003')
})

test('notify true rings and false is silent', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.emit({ type: 'message.created', message: text(10, c, 'loud', { notify: true }) })
  core.emit({ type: 'message.created', message: text(11, c, 'quiet') })
  await waitFor(() => bot.of('sendMessage').length === 2, 'two messages')
  expect(bot.of('sendMessage').map((call) => call.params.disable_notification)).toEqual([false, true])
})

test('a topic is created for the first message of a conversation that has none', async () => {
  const { core, bot } = await mirrorRig()
  const c = conversation(1, { title: 'Fresh', cwd: '/w/app' })
  core.conversations.push(c)
  core.emit({ type: 'message.created', message: text(10, c, 'hello') })
  await waitFor(() => bot.of('sendMessage').length === 1, 'sent')
  expect(bot.of('createForumTopic')).toHaveLength(1)
  expect(bot.of('sendMessage')[0]?.params.message_thread_id).toBe(501)
})

const allow = (n: number): ActionButton => ({
  id: ulid(n),
  action: { type: 'permission.verdict', permissionId: ulid(2), verdict: 'allow' },
  label: { text: 'Allow' },
})

const permission = (state: 'open' | 'allowed') => ({
  type: 'permission' as const,
  permissionId: ulid(2),
  tool: 'Bash',
  description: 'run ls',
  preview: 'ls',
  state,
})

test('a permission answered elsewhere edits the same Telegram message and removes the buttons', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const open = reply(10, c, [permission('open')], { actions: [[allow(20)]] })
  core.emit({ type: 'message.created', message: open })
  await waitFor(() => bot.of('sendMessage').length === 1, 'card sent')
  expect(bot.of('sendMessage')[0]?.params.reply_markup).toMatchObject({ inline_keyboard: [[{ callback_data: `b:${ulid(20)}` }]] })
  core.emit({ type: 'message.updated', message: { ...open, blocks: [permission('allowed')], actions: [] } })
  await waitFor(() => bot.of('editMessageText').length === 1, 'card edited')
  const edit = bot.of('editMessageText')[0]
  expect(edit?.params.message_id).toBe(1001)
  expect(edit?.params.reply_markup).toEqual({ inline_keyboard: [] })
  expect(bot.of('sendMessage')).toHaveLength(1)
})

test('the buttons of a long message sit on its last chunk only', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.emit({ type: 'message.created', message: reply(10, c, [{ type: 'markdown', text: words(1700).slice(0, 10000) }], { actions: [[allow(20)]] }) })
  await waitFor(() => bot.of('sendMessage').length === 3, 'three chunks')
  const markups = bot.of('sendMessage').map((call) => call.params.reply_markup)
  expect(markups[0]).toBeUndefined()
  expect(markups[1]).toBeUndefined()
  expect(markups[2]).toMatchObject({ inline_keyboard: [[{ callback_data: `b:${ulid(20)}` }]] })
})

test('an edit that shrinks deletes the extra chunks and one that grows sends the missing ones silently', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const m = text(10, c, words(1700).slice(0, 10000))
  core.emit({ type: 'message.created', message: m })
  await waitFor(() => bot.of('sendMessage').length === 3, 'three chunks')
  core.emit({ type: 'message.updated', message: { ...m, blocks: [{ type: 'markdown', text: 'short' }] } })
  await waitFor(() => bot.of('deleteMessage').length === 2, 'extra chunks deleted')
  expect(bot.of('editMessageText')).toHaveLength(1)
  expect(bot.of('deleteMessage').map((call) => call.params.message_id)).toEqual([1002, 1003])
  await waitFor(async () => (await core.ctx.refs.external('message', m.id)) === '1001', 'ref shortened')
  core.emit({ type: 'message.updated', message: { ...m, notify: true, blocks: [{ type: 'markdown', text: words(1700).slice(0, 6000) }] } })
  await waitFor(() => bot.of('sendMessage').length === 4, 'missing chunk sent')
  expect(bot.of('sendMessage')[3]?.params).toMatchObject({ message_thread_id: 601, disable_notification: true })
  expect(await core.ctx.refs.external('message', m.id)).toBe('1001,1004')
})

test('a deleted message is deleted in Telegram, every chunk, and its ref dropped', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const m = text(10, c, words(1700).slice(0, 6000))
  core.emit({ type: 'message.created', message: m })
  await waitFor(() => bot.of('sendMessage').length === 2, 'two chunks')
  core.emit({ type: 'message.deleted', id: m.id, conversationId: c.id })
  await waitFor(() => bot.of('deleteMessage').length === 2, 'both deleted')
  expect(bot.of('deleteMessage').map((call) => call.params.message_id)).toEqual([1001, 1002])
  expect(await core.ctx.refs.external('message', m.id)).toBeUndefined()
})

test('a message whose ref was swept is skipped on update, not re-sent', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.emit({ type: 'message.updated', message: text(10, c, 'old news') })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'event handled')
  expect(bot.of('sendMessage')).toHaveLength(0)
  expect(bot.of('editMessageText')).toHaveLength(0)
})

test('a message with nothing to show is not sent', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.emit({ type: 'message.created', message: reply(10, c, [{ type: 'status', calls: [] }]) })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'event handled')
  expect(bot.of('sendMessage')).toHaveLength(0)
})

test('messages of the owner typed in Telegram are not echoed, others are marked by where they came from', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const user = (n: number, origin: string, body: string) => text(n, c, body, { author: { kind: 'user' }, origin })
  core.emit({ type: 'message.created', message: user(10, 'telegram', 'from phone') })
  core.emit({ type: 'message.created', message: user(11, 'web', 'from panel') })
  core.emit({ type: 'message.created', message: user(12, 'terminal', 'from terminal') })
  core.emit({ type: 'message.created', message: text(13, c, 'from claude') })
  await waitFor(() => bot.of('sendMessage').length === 3, 'three sends')
  expect(bot.of('sendMessage').map((call) => call.params.text)).toEqual(['💻 from panel', '🧑‍💻 from terminal', 'from claude'])
  core.emit({ type: 'message.updated', message: user(10, 'telegram', 'edited on phone') })
  await waitFor(() => core.rigged.store.get('cursor') === 5, 'edit handled')
  expect(bot.of('editMessageText')).toHaveLength(0)
})

test('the done message carries the switch-to-the-other-mode button', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.emit({ type: 'message.created', message: reply(10, c, [{ type: 'notice', code: 'done' }]) })
  await waitFor(() => bot.of('sendMessage').length === 1, 'done sent')
  expect(bot.of('sendMessage')[0]?.params.reply_markup).toEqual({ inline_keyboard: [[{ text: '📱 Switch to away mode', callback_data: 'm:away' }]] })
  core.dashboard = { ...core.dashboard, mode: 'away' }
  core.emit({ type: 'message.created', message: reply(11, c, [{ type: 'notice', code: 'done' }]) })
  await waitFor(() => bot.of('sendMessage').length === 2, 'second done')
  expect(bot.of('sendMessage')[1]?.params.reply_markup).toEqual({ inline_keyboard: [[{ text: '🏠 Switch to desk mode', callback_data: 'm:desk' }]] })
})

test('a Telegram failure on one message is logged and the next event still flows', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  bot.script('sendMessage', { status: 500, description: 'Internal Server Error' })
  core.emit({ type: 'message.created', message: text(10, c, 'first') })
  core.emit({ type: 'message.created', message: text(11, c, 'second') })
  await waitFor(() => core.rigged.store.get('cursor') === 2, 'both handled')
  expect(bot.of('sendMessage').map((call) => call.params.text)).toEqual(['first', 'second'])
  expect(core.rigged.logged.some((entry) => entry.level === 'error')).toBe(true)
})

test('a conversation whose topic was deleted after it ended is dropped with a log, not recreated', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1, 601, { status: 'closed' })
  bot.script('sendMessage', { status: 400, description: 'Bad Request: message thread not found' })
  core.emit({ type: 'message.created', message: text(10, c, 'late') })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'event handled')
  expect(bot.of('createForumTopic')).toHaveLength(0)
  expect(core.rigged.logged.some((entry) => entry.level === 'warn')).toBe(true)
})

test('a deleted topic is recreated and the message lands in the new one', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  bot.script('sendMessage', { status: 400, description: 'Bad Request: message thread not found' })
  core.emit({ type: 'message.created', message: text(10, c, 'survivor') })
  await waitFor(() => bot.of('sendMessage').length === 2, 'resent')
  expect(bot.of('sendMessage')[1]?.params).toMatchObject({ message_thread_id: 501, text: 'survivor' })
})

const gone = { status: 400, description: 'Bad Request: message thread not found' }

test('a message sent while the topic is gone and cooling down still arrives once a topic exists, without blocking other conversations', async () => {
  const { core, bot, clock, sleeper } = await mirrorRig()
  const a = await threaded(core, 1)
  const b = await threaded(core, 2)
  bot.script('sendMessage', gone, { result: { message_id: 7 } }, gone)
  core.emit({ type: 'message.created', message: text(10, a, 'first') })
  await waitFor(() => bot.of('createForumTopic').length === 1, 'recreated once')
  core.emit({ type: 'message.created', message: text(11, a, 'parked one') })
  core.emit({ type: 'message.created', message: text(12, b, 'other chat') })
  await waitFor(() => bot.of('sendMessage').some((call) => call.params.text === 'other chat'), 'other conversation flows')
  await waitFor(() => core.rigged.store.get('cursor') === 3, 'stream moved on')
  expect(await core.ctx.refs.external('message', ulid(11))).toBeUndefined()
  expect(core.rigged.logged.some((entry) => entry.level === 'error' && entry.message.includes('within 30 s'))).toBe(true)
  clock.now += 31_000
  bot.script('sendMessage', gone)
  sleeper.release()
  await waitFor(() => bot.of('createForumTopic').length === 2, 'recreated after the cooldown')
  await waitFor(() => bot.of('sendMessage').some((call) => call.params.text === 'parked one' && call.params.message_thread_id === 502), 'parked message landed')
  expect(await core.ctx.refs.external('message', ulid(11))).toBeDefined()
})

test('messages of a conversation queue behind a parked one and keep their order', async () => {
  const { core, bot, clock, sleeper } = await mirrorRig()
  const a = await threaded(core, 1)
  bot.script('sendMessage', gone, { result: { message_id: 7 } }, gone)
  core.emit({ type: 'message.created', message: text(10, a, 'first') })
  await waitFor(() => bot.of('createForumTopic').length === 1, 'recreated once')
  core.emit({ type: 'message.created', message: text(11, a, 'parked') })
  core.emit({ type: 'message.created', message: text(12, a, 'after') })
  await waitFor(() => core.rigged.store.get('cursor') === 3, 'stream moved on')
  clock.now += 31_000
  bot.script('sendMessage', gone)
  sleeper.release()
  await waitFor(() => bot.of('sendMessage').some((call) => call.params.text === 'after'), 'after landed')
  const texts = bot.of('sendMessage').map((call) => call.params.text)
  expect(texts.indexOf('parked')).toBeLessThan(texts.indexOf('after'))
  expect(
    bot
      .of('sendMessage')
      .filter((call) => call.params.text === 'parked')
      .at(-1)?.params.message_thread_id,
  ).toBe(502)
})

test('a parked card that was edited meanwhile arrives in its latest state', async () => {
  const { core, bot, clock, sleeper } = await mirrorRig()
  const a = await threaded(core, 1)
  bot.script('sendMessage', gone, { result: { message_id: 7 } }, gone)
  core.emit({ type: 'message.created', message: text(10, a, 'first') })
  await waitFor(() => bot.of('createForumTopic').length === 1, 'recreated once')
  const parked = text(11, a, 'stale card')
  core.emit({ type: 'message.created', message: parked })
  await waitFor(() => core.rigged.store.get('cursor') === 2, 'parked')
  core.emit({ type: 'message.updated', message: { ...parked, blocks: [{ type: 'markdown', text: 'fresh card' }] } })
  await waitFor(() => core.rigged.store.get('cursor') === 3, 'update seen')
  clock.now += 31_000
  bot.script('sendMessage', gone)
  sleeper.release()
  await waitFor(() => bot.of('sendMessage').some((call) => call.params.text === 'fresh card' && call.params.message_thread_id === 502), 'latest state landed')
  expect(bot.of('sendMessage').filter((call) => call.params.text === 'stale card' && call.params.message_thread_id === 502)).toHaveLength(0)
})

test('a message parked when the adapter restarts is delivered once after the restart', async () => {
  const rig = await mirrorRig()
  const { core, bot } = rig
  const a = await threaded(core, 1)
  bot.script('sendMessage', gone, { result: { message_id: 7 } }, gone)
  core.emit({ type: 'message.created', message: text(10, a, 'first') })
  await waitFor(() => bot.of('createForumTopic').length === 1, 'recreated once')
  const parked = text(11, a, 'survives restart')
  core.messages.push(parked)
  core.emit({ type: 'message.created', message: parked })
  await waitFor(() => core.rigged.store.get('cursor') === 2, 'parked')
  await rig.restart()
  await waitFor(() => bot.of('sendMessage').some((call) => call.params.text === 'survives restart'), 'delivered after restart')
  await waitFor(() => !core.rigged.store.has(`parked:${parked.id}`), 'parked entry cleared')
  expect(await core.ctx.refs.external('message', parked.id)).toBeDefined()
  const landed = bot.of('sendMessage').filter((call) => call.params.text === 'survives restart')
  await rig.restart()
  await Bun.sleep(30)
  expect(bot.of('sendMessage').filter((call) => call.params.text === 'survives restart')).toHaveLength(landed.length)
})

const DAY_MS = 24 * 60 * 60 * 1000

test('message index rows older than the core message retention are pruned when a new message is indexed', async () => {
  const { core, bot, clock } = await mirrorRig()
  const c = await threaded(core, 1)
  const { messageRetentionDays } = core.ctx
  if (messageRetentionDays === null) throw new Error('retention is off')
  await core.ctx.kv.put('tg:5', { messageId: ulid(1), screen: false, at: clock.now - (messageRetentionDays + 1) * DAY_MS })
  await core.ctx.kv.put('tg:6', { messageId: ulid(2), screen: false, at: clock.now - (messageRetentionDays - 1) * DAY_MS })
  core.emit({ type: 'message.created', message: text(10, c, 'fresh') })
  await waitFor(() => bot.of('sendMessage').length === 1, 'sent')
  await waitFor(() => core.rigged.store.has('tg:1001'), 'indexed')
  expect(core.rigged.store.has('tg:5')).toBe(false)
  expect(core.rigged.store.has('tg:6')).toBe(true)
  expect(core.rigged.store.get('tg:1001')).toMatchObject({ messageId: ulid(10), at: clock.now })
})

test('an edit whose Telegram message vanished also removes its index rows', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const first = text(10, c, 'before')
  core.emit({ type: 'message.created', message: first })
  await waitFor(() => core.rigged.store.has('tg:1001'), 'indexed')
  bot.script('editMessageText', { status: 400, description: 'Bad Request: message to edit not found' })
  core.emit({ type: 'message.updated', message: { ...first, blocks: [{ type: 'markdown', text: 'after' }] } })
  await waitFor(() => bot.of('editMessageText').length === 1, 'edit tried')
  await waitFor(() => !core.rigged.store.has('tg:1001'), 'index row removed')
  expect(await core.ctx.refs.external('message', first.id)).toBeUndefined()
})

test('a delivery state change on a mirrored user message is not edited into Telegram but a real edit still is', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const sent = text(10, c, 'from panel', { author: { kind: 'user' }, origin: 'web', delivery: 'stored' })
  core.emit({ type: 'message.created', message: sent })
  await waitFor(() => bot.of('sendMessage').length === 1, 'mirrored')
  core.emit({ type: 'message.updated', message: { ...sent, delivery: 'delivered' } })
  core.emit({ type: 'message.updated', message: { ...sent, delivery: 'delivered', editedAt: 5, blocks: [{ type: 'markdown', text: 'fixed' }] } })
  await waitFor(() => bot.of('editMessageText').length === 1, 'real edit applied')
  expect(String(bot.of('editMessageText')[0]?.params.text)).toContain('fixed')
  core.emit({ type: 'message.updated', message: { ...sent, delivery: 'delivered', editedAt: 5, blocks: [{ type: 'markdown', text: 'fixed' }] } })
  await waitFor(() => core.rigged.store.get('cursor') === 4, 'all events handled')
  expect(bot.of('editMessageText')).toHaveLength(1)
})

test('after a restart a read mark on a mirrored user message is not edited into Telegram', async () => {
  const rig = await mirrorRig()
  const { core, bot } = rig
  const c = await threaded(core, 1)
  const sent = text(10, c, 'from panel', { author: { kind: 'user' }, origin: 'web', delivery: 'delivered' })
  core.emit({ type: 'message.created', message: sent })
  await waitFor(() => bot.of('sendMessage').length === 1, 'mirrored')
  await rig.restart()
  core.emit({ type: 'message.updated', message: { ...sent, delivery: 'read' } })
  await waitFor(() => core.rigged.store.get('cursor') === 2, 'event handled')
  expect(bot.of('editMessageText')).toHaveLength(0)
  core.emit({ type: 'message.updated', message: { ...sent, delivery: 'read', editedAt: 5, blocks: [{ type: 'markdown', text: 'fixed' }] } })
  await waitFor(() => bot.of('editMessageText').length === 1, 'real edit applied')
})
