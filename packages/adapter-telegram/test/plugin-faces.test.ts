import { afterEach, expect, test } from 'bun:test'
import { conversation, ulid } from '@scherff/sdk/testing'
import type { ActionButton, DashboardState } from '@scherff/sdk'
import { waitFor } from './support/fake-bot'
import { cleanMirrorRigs, mirrorRig, reply, text, threaded } from './support/mirror-rig'
import type { MirrorRig } from './support/mirror-rig'
import { inboundRig, owner, tap } from './support/inbound-rig'
import { dashboardState } from './support/dashboard-state'

afterEach(cleanMirrorRigs)

const PLUGIN = { kind: 'plugin' as const, plugin: 'svc', title: 'Service topic' }
const CONTROL = conversation(900, { kind: 'control', title: 'control' })

function keyboardOf(rig: MirrorRig, method: string): { text: string; callback_data?: string }[][] {
  const markup = rig.bot.of(method)[0]?.params.reply_markup as { inline_keyboard: { text: string; callback_data?: string }[][] } | undefined
  return markup?.inline_keyboard ?? []
}

test('a plugin conversation gets its topic at the first message and keeps the plugin title', async () => {
  const { core, bot } = await mirrorRig()
  const c = conversation(1, PLUGIN)
  core.conversations.push(c)
  core.emit({ type: 'message.created', message: text(10, c, 'hello') })
  await waitFor(() => bot.of('sendMessage').length === 1, 'sent')
  expect(bot.of('createForumTopic').map((call) => call.params.name)).toEqual(['Service topic'])
  core.emit({ type: 'dashboard.updated', state: dashboardState() })
  core.emit({ type: 'conversation.updated', conversation: { ...c, title: 'Service topic' } })
  await waitFor(() => core.rigged.store.get('cursor') === 3, 'events handled')
  expect(bot.of('editForumTopic')).toHaveLength(0)
})

test('closing a plugin conversation closes its topic and reopening it reopens the topic', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1, 601, PLUGIN)
  core.emit({ type: 'conversation.closed', conversation: { ...c, status: 'closed' } })
  await waitFor(() => bot.of('closeForumTopic').length === 1, 'closed')
  expect(bot.of('closeForumTopic')[0]?.params).toMatchObject({ message_thread_id: 601 })
  core.emit({ type: 'conversation.reopened', conversation: c })
  await waitFor(() => bot.of('reopenForumTopic').length === 1, 'reopened')
  expect(bot.of('reopenForumTopic')[0]?.params).toMatchObject({ message_thread_id: 601 })
})

test('a reopened conversation without a topic creates nothing and a reopened topic already open is not an error', async () => {
  const { core, bot } = await mirrorRig()
  core.emit({ type: 'conversation.reopened', conversation: conversation(2, PLUGIN) })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'handled')
  expect(bot.of('reopenForumTopic')).toHaveLength(0)
  expect(bot.of('createForumTopic')).toHaveLength(0)
  const c = await threaded(core, 3, 603, PLUGIN)
  bot.script('reopenForumTopic', { status: 400, description: 'Bad Request: TOPIC_NOT_MODIFIED' })
  core.emit({ type: 'conversation.reopened', conversation: c })
  await waitFor(() => core.rigged.store.get('cursor') === 2, 'handled again')
  expect(bot.of('reopenForumTopic')).toHaveLength(1)
})

test('a session close without a successor still leaves its topic open', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.emit({ type: 'conversation.closed', conversation: { ...c, status: 'closed' } })
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'handled')
  expect(bot.of('closeForumTopic')).toHaveLength(0)
})

const pluginButton = (id: string, plugin = 'svc'): DashboardState['plugins'][number] => ({
  plugin,
  id,
  label: { text: `Button ${id}` },
  action: { type: 'plugin.action', plugin, kind: 'menu', payload: { id, filler: 'x'.repeat(4000) } },
})

test('dashboard plugin buttons appear as one row, fit 64 bytes with a 4 KiB payload and act', async () => {
  const state = dashboardState({ plugins: [pluginButton('a'), pluginButton('b')] })
  const rig = await mirrorRig({}, (core) => {
    core.conversations.push(CONTROL)
    core.dashboard = state
  })
  await waitFor(() => rig.bot.of('sendMessage').length === 1, 'dashboard sent')
  const row = keyboardOf(rig, 'sendMessage').find((entry) => entry[0]?.text === 'Button a')
  expect(row?.map((button) => button.text)).toEqual(['Button a', 'Button b'])
  for (const button of row ?? []) expect(new TextEncoder().encode(button.callback_data ?? '').length).toBeLessThanOrEqual(64)
  rig.bot.push(tap(row?.[1]?.callback_data ?? ''))
  await waitFor(() => rig.core.sent.length === 1, 'tap performed')
  expect(rig.core.sent[0]).toEqual({ type: 'perform', action: pluginButton('b').action })
})

test('another plugin gets its own dashboard row', async () => {
  const state = dashboardState({ plugins: [pluginButton('a'), pluginButton('b', 'other')] })
  const rig = await mirrorRig({}, (core) => {
    core.conversations.push(CONTROL)
    core.dashboard = state
  })
  await waitFor(() => rig.bot.of('sendMessage').length === 1, 'dashboard sent')
  const rows = keyboardOf(rig, 'sendMessage').filter((entry) => entry[0]?.text.startsWith('Button') === true)
  expect(rows.map((row) => row.map((button) => button.text))).toEqual([['Button a'], ['Button b']])
})

test('a plugin message button is a core button that invokes its action', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1, 601, PLUGIN)
  const button: ActionButton = { id: ulid(20), action: { type: 'plugin.action', plugin: 'svc', kind: 'go' }, label: { text: 'Go' } }
  core.emit({
    type: 'message.created',
    message: reply(10, c, [{ type: 'markdown', text: 'pick' }], { author: { kind: 'plugin', plugin: 'svc' }, actions: [[button]] }),
  })
  await waitFor(() => bot.of('sendMessage').length === 1, 'sent')
  expect(keyboardOf({ bot } as MirrorRig, 'sendMessage')[0]?.[0]?.callback_data).toBe(`b:${ulid(20)}`)
  bot.push(tap(`b:${ulid(20)}`))
  await waitFor(() => core.sent.length === 1, 'invoked')
  expect(core.sent[0]).toEqual({ type: 'invokeAction', actionId: ulid(20) })
})

test('text and a photo in a plugin topic reach userMessage and uploadFile', async () => {
  const rig = await inboundRig(1, PLUGIN)
  await rig.send(owner(rig.thread, { message_id: 71, text: 'hi' }))
  expect(rig.core.sent.at(-1)).toMatchObject({ type: 'userMessage', conversationId: rig.conversation.id, text: 'hi' })
  rig.bot.file('docs/p', new Uint8Array([7, 8]))
  await rig.send(owner(rig.thread, { message_id: 72, caption: 'see', photo: [{ file_id: 'p', file_unique_id: 'u9', file_size: 2 }] }))
  const upload = rig.core.sent.at(-1)
  expect(upload).toMatchObject({ type: 'uploadFile', conversationId: rig.conversation.id, image: true, caption: 'see' })
})
