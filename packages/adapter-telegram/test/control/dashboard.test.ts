import { afterEach, expect, test } from 'bun:test'
import { conversation, fakeCore, ulid } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'
import type { DashboardState } from '@scherff/sdk'
import { createAdapter } from '../../src/index'
import { waitFor, fakeBot, FAKE_TOKEN } from '../support/fake-bot'
import { cleanMirrorRigs, mirrorRig, threaded } from '../support/mirror-rig'
import type { MirrorRig } from '../support/mirror-rig'
import { tap } from '../support/inbound-rig'
import { dashboardState, machineEntry, sessionEntry } from '../support/dashboard-state'

afterEach(cleanMirrorRigs)

const CONTROL = conversation(900, { kind: 'control', title: 'control' })

function withControl(state: DashboardState = dashboardState()): (core: FakeCore) => void {
  return (core) => {
    core.conversations.push(CONTROL)
    core.dashboard = state
  }
}

function params(rig: MirrorRig, method: string, index = 0): Record<string, unknown> {
  return rig.bot.of(method)[index]?.params ?? {}
}

function keyboardOf(call: Record<string, unknown> | undefined): { text: string; callback_data?: string }[][] {
  const markup = call?.reply_markup as { inline_keyboard: { text: string; callback_data?: string }[][] } | undefined
  return markup?.inline_keyboard ?? []
}

function update(rig: MirrorRig, state: DashboardState): void {
  rig.core.dashboard = state
  rig.core.emit({ type: 'dashboard.updated', state })
}

test('the first start creates the control topic and a silent pinned dashboard message', async () => {
  const rig = await mirrorRig({}, withControl(dashboardState({ sessions: [sessionEntry(1)] })))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'dashboard pinned')
  expect(rig.bot.of('createForumTopic').map((call) => call.params.name)).toEqual(['🎛 Control'])
  const sent = params(rig, 'sendMessage')
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
  expect(sent.message_thread_id).toBe(501)
  expect(sent.disable_notification).toBe(true)
  expect(String(sent.text)).toStartWith('🎛 Control\nMode: 🏠 At desk')
  expect(keyboardOf(sent)[0]?.[0]?.text).toBe('🟢 Session 1')
  expect(params(rig, 'pinChatMessage').disable_notification).toBe(true)
  expect(params(rig, 'pinChatMessage').message_id).toBe(1001)
  expect(rig.core.rigged.store.get('control')).toEqual({ threadId: 501, messageId: 1001 })
})

test('a restart edits the stored dashboard message instead of sending a new one', async () => {
  const core = fakeCore()
  const bot = fakeBot()
  withControl(dashboardState({ sessions: [sessionEntry(1)] }))(core)
  const options = { token: FAKE_TOKEN, chatId: -100, ownerId: 1, apiBase: bot.url }
  const first = createAdapter(options, { pollSeconds: 1, sleep: () => new Promise<void>(() => undefined) })
  await first.start(core.ctx)
  await waitFor(() => bot.of('pinChatMessage').length === 1, 'pinned')
  await first.stop()
  const second = createAdapter(options, { pollSeconds: 1, sleep: () => new Promise<void>(() => undefined) })
  await second.start(core.ctx)
  await waitFor(() => bot.of('editMessageText').length === 1, 'edited')
  expect(bot.of('sendMessage')).toHaveLength(1)
  expect(bot.of('createForumTopic')).toHaveLength(1)
  expect(bot.of('editMessageText')[0]?.params.message_id).toBe(1001)
  await second.stop()
  await bot.stop()
})

test('a state that renders the same makes no call', async () => {
  const rig = await mirrorRig({}, withControl())
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  rig.clock.now += 10_000
  update(rig, dashboardState({ quota: { x: { level: 'ok', max: 1 } } }))
  await waitFor(() => rig.core.rigged.store.get('cursor') === 1, 'event handled')
  await Bun.sleep(30)
  expect(rig.bot.of('editMessageText')).toHaveLength(0)
})

test('ten updates within a second are at most two edits and the last state wins', async () => {
  const rig = await mirrorRig({}, withControl())
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  for (let n = 1; n <= 10; n += 1) update(rig, dashboardState({ sessions: [sessionEntry(n)] }))
  await waitFor(() => rig.core.rigged.store.get('cursor') === 10, 'events handled')
  rig.sleeper.release()
  await waitFor(() => rig.bot.of('editMessageText').length >= 1, 'edit')
  await Bun.sleep(30)
  const edits = rig.bot.of('editMessageText')
  expect(edits.length).toBeLessThanOrEqual(2)
  expect(keyboardOf(edits.at(-1)?.params)[0]?.[0]?.text).toBe('🟢 Session 10')
  expect(rig.sleeper.asked).toContain(2000)
})

test('a deleted dashboard message is sent and pinned again, at most once per 30 seconds', async () => {
  const rig = await mirrorRig({}, withControl())
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  const gone = { status: 400, description: 'Bad Request: message to edit not found' }
  rig.bot.script('editMessageText', gone, gone)
  rig.clock.now += 5000
  update(rig, dashboardState({ sessions: [sessionEntry(1)] }))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 2, 'healed')
  expect(rig.bot.of('sendMessage')).toHaveLength(2)
  expect(rig.core.rigged.store.get('control')).toEqual({ threadId: 501, messageId: 1002 })
  rig.clock.now += 5000
  update(rig, dashboardState({ sessions: [sessionEntry(2)] }))
  await waitFor(() => rig.bot.of('editMessageText').length === 2, 'second edit tried')
  await Bun.sleep(30)
  expect(rig.bot.of('sendMessage')).toHaveLength(2)
  rig.bot.script('editMessageText', gone)
  rig.clock.now += 30_000
  update(rig, dashboardState({ sessions: [sessionEntry(3)] }))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 3, 'healed again after the cooldown')
})

test('a deleted control topic gets one new topic and a fresh dashboard in it', async () => {
  const rig = await mirrorRig({}, withControl())
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  rig.bot.script('editMessageText', { status: 400, description: 'Bad Request: message thread not found' })
  rig.clock.now += 5000
  update(rig, dashboardState({ sessions: [sessionEntry(1)] }))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 2, 'recreated')
  expect(rig.bot.of('createForumTopic')).toHaveLength(2)
  expect(params(rig, 'sendMessage', 1).message_thread_id).toBe(502)
  expect(rig.core.rigged.store.get('control')).toEqual({ threadId: 502, messageId: 1002 })
})

test('a control conversation that opens after the start gets its topic and dashboard then', async () => {
  const rig = await mirrorRig()
  await Bun.sleep(30)
  expect(rig.bot.of('createForumTopic')).toHaveLength(0)
  rig.core.conversations.push(CONTROL)
  rig.core.emit({ type: 'conversation.opened', conversation: CONTROL })
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  expect(rig.bot.of('createForumTopic').map((call) => call.params.name)).toEqual(['🎛 Control'])
})

test('a closed session leaves the dashboard rows', async () => {
  const rig = await mirrorRig({}, withControl(dashboardState({ sessions: [sessionEntry(1), sessionEntry(2)] })))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  rig.clock.now += 5000
  update(rig, dashboardState({ sessions: [sessionEntry(2)] }))
  await waitFor(() => rig.bot.of('editMessageText').length === 1, 'edited')
  const rows = keyboardOf(params(rig, 'editMessageText')).map((row) => row[0]?.text)
  expect(rows).toContain('🟢 Session 2')
  expect(rows).not.toContain('🟢 Session 1')
})

test('every dashboard button fits 64 bytes and a tap performs its action', async () => {
  const accounts = {
    claude: [
      { id: 'a', label: 'main', isDefault: true, removable: false },
      { id: 'b', label: 'spare', isDefault: false, removable: true },
    ],
  }
  const rig = await mirrorRig({}, withControl(dashboardState({ sessions: [sessionEntry(1)], machines: [machineEntry({ accounts })], sync: true })))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  const buttons = keyboardOf(params(rig, 'sendMessage')).flat()
  for (const button of buttons) expect(new TextEncoder().encode(button.callback_data ?? '').length).toBeLessThanOrEqual(64)
  const keyed = buttons.filter((button) => button.callback_data?.startsWith('d:') === true)
  expect(keyed.length).toBe(3)
  for (const button of keyed) await tapAndWait(rig, button.callback_data ?? '')
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'session.close', conversationId: ulid(1), confirm: false } },
    { type: 'perform', action: { type: 'account.remove', machineId: 'box', provider: 'claude', accountId: 'b', confirm: false } },
    { type: 'perform', action: { type: 'account.loginStart', machineId: 'box', provider: 'claude' } },
  ])
})

async function tapAndWait(rig: MirrorRig, data: string): Promise<void> {
  const before = rig.bot.of('answerCallbackQuery').length
  rig.bot.push(tap(data))
  await waitFor(() => rig.bot.of('answerCallbackQuery').length > before, `tap ${data} answered`)
}

test('the mode, mirror and sync buttons send the settings actions', async () => {
  const rig = await mirrorRig({}, withControl(dashboardState({ sync: true })))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  await tapAndWait(rig, 'm:away')
  await tapAndWait(rig, 'l:summary')
  await tapAndWait(rig, 'y:off')
  expect(rig.core.sent).toEqual([
    { type: 'perform', action: { type: 'settings.mode', mode: 'away' } },
    { type: 'perform', action: { type: 'settings.mirror', level: 'summary' } },
    { type: 'perform', action: { type: 'settings.sync', on: false } },
  ])
  await tapAndWait(rig, 'l:bogus')
  await tapAndWait(rig, 'y:maybe')
  expect(rig.core.sent).toHaveLength(3)
})

test('a button of a replaced dashboard still resolves to its own action and an unknown key says the action is stale', async () => {
  const rig = await mirrorRig({}, withControl(dashboardState({ sessions: [sessionEntry(1)] })))
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  const oldKey = keyboardOf(params(rig, 'sendMessage'))[0]?.[1]?.callback_data ?? ''
  rig.clock.now += 5000
  update(rig, dashboardState({ sessions: [sessionEntry(2)] }))
  await waitFor(() => rig.bot.of('editMessageText').length === 1, 'edited')
  await tapAndWait(rig, oldKey)
  expect(rig.core.sent[0]).toEqual({ type: 'perform', action: { type: 'session.close', conversationId: ulid(1), confirm: false } })
  await tapAndWait(rig, 'd:unknownkey')
  expect(rig.core.sent).toHaveLength(1)
  expect(rig.bot.of('answerCallbackQuery').at(-1)?.params.text).toBe('This action no longer applies')
})

test('the session row tap puts a silent finger in that session topic', async () => {
  const rig = await mirrorRig({}, withControl(dashboardState({ sessions: [sessionEntry(1)] })))
  const c = await threaded(rig.core, 1, 640)
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  await tapAndWait(rig, `p:${c.id}`)
  const pings = rig.bot.of('sendMessage').filter((call) => call.params.text === '👉')
  expect(pings).toHaveLength(1)
  expect(pings[0]?.params.message_thread_id).toBe(640)
  expect(pings[0]?.params.disable_notification).toBe(true)
})

test('the session row tap creates the session topic when it has none', async () => {
  const rig = await mirrorRig({}, withControl(dashboardState({ sessions: [sessionEntry(1)] })))
  const c = conversation(1, { title: 'Chat 1', cwd: '/w/app' })
  rig.core.conversations.push(c)
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  await tapAndWait(rig, `p:${c.id}`)
  expect(rig.bot.of('createForumTopic')).toHaveLength(2)
  const ping = rig.bot.of('sendMessage').find((call) => call.params.text === '👉')
  expect(ping?.params.message_thread_id).toBe(502)
})

test('a ping for an unknown conversation says the action is stale', async () => {
  const rig = await mirrorRig({}, withControl())
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  await tapAndWait(rig, `p:${ulid(77)}`)
  expect(rig.bot.of('answerCallbackQuery').at(-1)?.params.text).toBe('This action no longer applies')
  expect(rig.bot.of('sendMessage').filter((call) => call.params.text === '👉')).toHaveLength(0)
})

test('control conversation notices with buttons appear in the control topic', async () => {
  const rig = await mirrorRig({}, withControl())
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'pinned')
  const actionId = ulid(31)
  rig.core.emit({
    type: 'message.created',
    message: {
      id: ulid(30),
      conversationId: CONTROL.id,
      author: { kind: 'system' },
      blocks: [{ type: 'notice', code: 'remove_confirm', params: { account: 'spare' } }],
      actions: [
        [
          {
            id: actionId,
            action: { type: 'account.remove', machineId: 'box', provider: 'claude', accountId: 'b', confirm: true },
            label: { code: 'button_remove' },
          },
        ],
      ],
      notify: true,
      createdAt: 5,
    },
  })
  await waitFor(() => rig.bot.of('sendMessage').length === 2, 'notice sent')
  const notice = params(rig, 'sendMessage', 1)
  expect(notice.message_thread_id).toBe(501)
  expect(keyboardOf(notice)[0]?.[0]?.callback_data).toBe(`b:${actionId}`)
  expect(rig.bot.of('createForumTopic')).toHaveLength(1)
})
