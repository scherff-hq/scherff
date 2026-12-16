import { afterEach, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { conversation, fakeCore } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'
import { createAdapter } from '../../src/index'
import { renderDashboard } from '../../src/control/render'
import { dashboardState } from '../support/dashboard-state'
import { FAKE_TOKEN, fakeBot, waitFor } from '../support/fake-bot'
import { tap } from '../support/inbound-rig'
import { cleanMirrorRigs, mirrorRig } from '../support/mirror-rig'
import type { MirrorRig } from '../support/mirror-rig'

const dirs: string[] = []

afterEach(async () => {
  await cleanMirrorRigs()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const FIVE_MINUTES = 5 * 60_000
const LINK = 'https://panel.test/login#abc'

function script(body: string): string[] {
  const dir = mkdtempSync('/tmp/sh-wl-')
  dirs.push(dir)
  const file = join(dir, 'panel.sh')
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return [file]
}

const working = (): string[] =>
  script('case "$1" in\n  login-link) echo "' + LINK + '"; echo "second line";;\n  revoke) echo "Every web session is signed out";;\nesac')

function withControl(core: FakeCore): void {
  core.conversations.push(conversation(900, { kind: 'control', title: 'control' }))
  core.dashboard = dashboardState()
}

function offsetOf(rig: MirrorRig): number {
  const value = rig.core.rigged.store.get('offset')
  return typeof value === 'number' ? value : 0
}

async function press(rig: MirrorRig, data: string): Promise<void> {
  const base = offsetOf(rig)
  rig.bot.push(tap(data, { message_id: 1001, message_thread_id: 501 }))
  await waitFor(() => offsetOf(rig) > base, 'tap handled')
}

async function login(command: string[], extra = {}): Promise<MirrorRig> {
  const rig = await mirrorRig(extra, withControl, { webLogin: { command } })
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'dashboard pinned')
  return rig
}

function labels(rig: MirrorRig): string[] {
  const markup = rig.bot.of('sendMessage')[0]?.params.reply_markup as { inline_keyboard: { text: string }[][] } | undefined
  return (markup?.inline_keyboard ?? []).flat().map((button) => button.text)
}

test('the login and revoke buttons are absent without the webLogin option', async () => {
  const rig = await mirrorRig({}, withControl)
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'dashboard pinned')
  expect(labels(rig).some((text) => text.includes('Panel'))).toBe(false)
  const view = renderDashboard(dashboardState(), 'en', 0)
  expect(view.rows.flat().some((button) => button.data?.startsWith('a:') === true)).toBe(false)
})

test('the two buttons sit before the settings rows when webLogin is set', async () => {
  const rig = await login(working())
  const rows = labels(rig)
  expect(rows.slice(-4)).toEqual(['🔑 Panel login', '🚪 Sign out every panel login', '📱 Switch to away mode', '📋 Switch to summary'])
  const view = renderDashboard(dashboardState(), 'tr', 0, true)
  expect(view.rows.at(-3)?.[0]).toMatchObject({ text: '🔑 Panel girişi', data: 'a:login' })
  expect(view.rows.at(-2)?.[0]).toMatchObject({ data: 'a:revoke' })
})

test('the login button posts the first line as a silent link without a preview and deletes it after five minutes', async () => {
  const rig = await login(working())
  await press(rig, 'a:login')
  const sent = rig.bot.of('sendMessage')[1]?.params
  expect(sent?.text).toBe(LINK)
  expect(sent?.message_thread_id).toBe(501)
  expect(sent?.disable_notification).toBe(true)
  expect(JSON.stringify(sent?.link_preview_options)).toContain('true')
  expect(rig.sleeper.asked).toContain(FIVE_MINUTES)
  expect(rig.bot.of('deleteMessage')).toHaveLength(0)
  rig.sleeper.release()
  await waitFor(() => rig.bot.of('deleteMessage').length === 1, 'link deleted')
  expect(rig.bot.of('deleteMessage')[0]?.params.message_id).toBe(1002)
  await waitFor(() => ((rig.core.rigged.store.get('panel-links') as unknown[] | undefined)?.length ?? 0) === 0, 'pending list emptied')
})

test('a link still pending when the hub restarts is deleted after the restart, at the original time', async () => {
  const core = fakeCore()
  withControl(core)
  const bot = fakeBot()
  const clock = { now: 1_000_000 }
  const options = { token: FAKE_TOKEN, chatId: -100, ownerId: 1, apiBase: bot.url, webLogin: { command: working() } }
  const never = (): Promise<void> => new Promise<void>(() => undefined)
  const first = createAdapter(options, { pollSeconds: 1, now: () => clock.now, sleep: never })
  await first.start(core.ctx)
  await waitFor(() => bot.of('pinChatMessage').length === 1, 'pinned')
  bot.push(tap('a:login', { message_id: 1001, message_thread_id: 501 }))
  await waitFor(() => bot.of('sendMessage').length === 2, 'link posted')
  await waitFor(() => ((core.rigged.store.get('panel-links') as unknown[] | undefined)?.length ?? 0) === 1, 'link stored')
  await first.stop()
  expect(bot.of('deleteMessage')).toHaveLength(0)
  clock.now += 120_000
  const asked: number[] = []
  const second = createAdapter(options, {
    pollSeconds: 1,
    now: () => clock.now,
    sleep: (ms) => {
      asked.push(ms)
      return ms === FIVE_MINUTES - 120_000 ? Promise.resolve() : never()
    },
  })
  await second.start(core.ctx)
  await waitFor(() => bot.of('deleteMessage').length === 1, 'deleted after restart')
  expect(asked).toContain(FIVE_MINUTES - 120_000)
  expect(bot.of('deleteMessage')[0]?.params.message_id).toBe(1002)
  await second.stop()
  await bot.stop()
})

test('the revoke button runs revoke and answers from the catalog', async () => {
  const rig = await login(script('[ "$1" = revoke ] && echo ok && echo "$@" > "$(dirname "$0")/args"'))
  await press(rig, 'a:revoke')
  const answered = rig.bot.of('answerCallbackQuery').at(-1)?.params.text
  expect(answered).toBe('Panel logins are closed.')
  expect(await Bun.file(join(dirs.at(-1) ?? '', 'args')).text()).toBe('revoke\n')
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})

test('a failing command answers a catalog error and logs stderr, nothing is posted', async () => {
  const rig = await login(script('echo "boom detail" >&2; exit 3'))
  await press(rig, 'a:login')
  expect(rig.bot.of('answerCallbackQuery').at(-1)?.params.text).toBe('The panel command failed.')
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
  expect(JSON.stringify(rig.core.rigged.logged)).toContain('boom detail')
  expect(String(rig.bot.of('answerCallbackQuery').at(-1)?.params.text)).not.toContain('boom')
})

test('output that is not an http link is refused and never posted', async () => {
  const rig = await login(script('echo "javascript:alert(1)"'))
  await press(rig, 'a:login')
  expect(rig.bot.of('answerCallbackQuery').at(-1)?.params.text).toBe('The panel command failed.')
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})

test('a command that runs past the timeout is killed and answered as failed', async () => {
  const rig = await login(script('sleep 5 &\nwait'), { commandTimeoutMs: 150 })
  await press(rig, 'a:login')
  expect(rig.bot.of('answerCallbackQuery').at(-1)?.params.text).toBe('The panel command failed.')
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})

test('a tap from a stranger runs nothing', async () => {
  const rig = await login(script('echo ran > "$(dirname "$0")/ran"; echo ' + LINK))
  const base = offsetOf(rig)
  rig.bot.push(tap('a:login', { message_id: 1001, message_thread_id: 501 }, 77))
  await waitFor(() => offsetOf(rig) > base, 'tap handled')
  expect(await Bun.file(join(dirs.at(-1) ?? '', 'ran')).exists()).toBe(false)
  expect(rig.bot.of('sendMessage')).toHaveLength(1)
})
