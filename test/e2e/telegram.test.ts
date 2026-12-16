import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { createAdapter } from '@scherff/adapter-telegram'
import { createCore } from '@scherff/core'
import type { Adapter } from '@scherff/sdk'
import { FAKE_TOKEN, fakeBot, waitFor } from '../../packages/adapter-telegram/test/support/fake-bot'
import type { BotCall, FakeBot } from '../../packages/adapter-telegram/test/support/fake-bot'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import type { StoreEnv } from '../../packages/core/test/support/stores'
import { FakeAdapter } from '../../packages/core/test/support/fake-adapter'
import { cleanupDirs } from '../../packages/agent/test/support/sessions'
import { assistantLine, appendTranscript, heavyLine, hubConfig, seedTranscript, userLine, world } from './support'
import type { AgentRig, World } from './support'

const CWD = '/x/demo'
const SID2 = '8e4a2d3b-6c7f-4a91-8b2c-3d4e5f6a7b8c'
const CHAT = -100
const OWNER = 1

function telegram(bot: FakeBot): Adapter {
  return createAdapter({ token: FAKE_TOKEN, chatId: CHAT, ownerId: OWNER, apiBase: bot.url }, { pollSeconds: 1 })
}

let nextMessage = 9000

function ownerText(bot: FakeBot, thread: number, text: string): void {
  bot.push({ message: { message_id: ++nextMessage, from: { id: OWNER }, chat: { id: CHAT }, message_thread_id: thread, text } })
}

function ownerTap(bot: FakeBot, thread: number, data: string): void {
  bot.push({
    callback_query: {
      id: `cb-${String(++nextMessage)}`,
      from: { id: OWNER },
      data,
      message: { message_id: 900, chat: { id: CHAT }, message_thread_id: thread },
    },
  })
}

function textOf(call: BotCall): string {
  return typeof call.params.text === 'string' ? call.params.text : ''
}

function buttonsOf(call: BotCall): { text: string; callback_data?: string }[] {
  const markup = call.params.reply_markup
  if (typeof markup !== 'object' || markup === null) return []
  const rows: unknown = Reflect.get(markup, 'inline_keyboard')
  return Array.isArray(rows) ? (rows.flat() as { text: string; callback_data?: string }[]) : []
}

function sentWith(bot: FakeBot, needle: string): BotCall | undefined {
  return bot.of('sendMessage').find((call) => textOf(call).includes(needle))
}

function threadOf(call: BotCall): number {
  return Number(call.params.message_thread_id)
}

interface Rig {
  w: World
  bot: FakeBot
  rig: AgentRig
}

async function withTelegram(env: StoreEnv, fn: (rig: Rig) => Promise<void>): Promise<void> {
  const bot = fakeBot()
  const w = await world(env, { adapters: [telegram(bot)] })
  try {
    const rig = await w.agent('MacBook', {
      rollover: { thresholdTokens: 1_000_000, helloTimeoutMs: 5000 },
      favorites: [{ label: 'demo', path: CWD }],
    })
    await fn({ w, bot, rig })
  } finally {
    await w.stop()
    await bot.stop()
    cleanupDirs()
  }
}

async function idle(w: World, conversationId: string): Promise<void> {
  await until(async () => (await w.adapter.ctx?.dashboard())?.sessions.some((s) => s.conversationId === conversationId && s.status === 'idle') === true)
}

async function startTopic(rig: Rig, tag = 't1') {
  const opened = await rig.w.openSession(rig.rig, tag, CWD, { name: 'base' })
  await idle(rig.w, opened.conversation.id)
  appendTranscript(opened.path, [assistantLine('hello from the assistant', CWD)])
  await rig.rig.hook({ ...opened.base, hook_event_name: 'Stop' })
  await waitFor(() => sentWith(rig.bot, 'hello from the assistant') !== undefined, 'the reply in Telegram', 2000)
  const reply = sentWith(rig.bot, 'hello from the assistant')
  if (reply === undefined) throw new Error('no reply')
  return { ...opened, thread: threadOf(reply), reply }
}

eachStore('an owner text in a topic reaches the bridge as inbound and the assistant reply comes back as a silent chunk', async (env) => {
  await withTelegram(env, async (rig) => {
    const { bridge, thread, reply, conversation } = await startTopic(rig)
    expect(reply.params.disable_notification).toBe(true)
    expect(rig.bot.of('createForumTopic')).toHaveLength(2)
    ownerText(rig.bot, thread, 'run the tests')
    await until(() => bridge.got.length === 1)
    expect(bridge.got[0]).toEqual({ type: 'inbound', text: 'run the tests' })
    const stored = (await rig.w.messages(conversation.id)).filter((m) => m.origin === 'telegram')
    expect(stored).toHaveLength(1)
    await Bun.sleep(150)
    expect(rig.bot.of('sendMessage').filter((c) => textOf(c).includes('run the tests'))).toHaveLength(0)
    expect(bridge.got).toHaveLength(1)
  })
})

eachStore('a permission card in Telegram is allowed with a tap and edited in place', async (env) => {
  await withTelegram(env, async (rig) => {
    const { bridge, thread } = await startTopic(rig)
    bridge.ws.send(JSON.stringify({ type: 'permission_request', request_id: 'perm1', tool_name: 'Bash', description: 'bun test', input_preview: 'bun test' }))
    await waitFor(() => sentWith(rig.bot, 'bun test') !== undefined, 'the permission card', 2000)
    const card = sentWith(rig.bot, 'bun test')
    if (card === undefined) throw new Error('no card')
    const allow = buttonsOf(card).find((b) => b.callback_data?.startsWith('b:') === true)
    if (allow?.callback_data === undefined) throw new Error('no button')
    expect(threadOf(card)).toBe(thread)
    ownerTap(rig.bot, thread, allow.callback_data)
    await until(() => bridge.got.some((m) => m.type === 'verdict'))
    expect(bridge.got.find((m) => m.type === 'verdict')).toEqual({ type: 'verdict', request_id: 'perm1', behavior: 'allow' })
    await waitFor(() => rig.bot.of('editMessageText').length > 0, 'the card edit', 2000)
    await waitFor(() => rig.bot.of('answerCallbackQuery').length > 0, 'the tap answer', 2000)
    expect(rig.bot.of('answerCallbackQuery')).toHaveLength(1)
  })
})

eachStore('a message sent while the session is busy is held and the send now button delivers it', async (env) => {
  await withTelegram(env, async (rig) => {
    const { bridge, thread } = await startTopic(rig)
    ownerText(rig.bot, thread, 'first')
    await until(() => bridge.got.length === 1)
    ownerText(rig.bot, thread, 'second while busy')
    await waitFor(() => rig.bot.of('sendMessage').some((c) => buttonsOf(c).some((b) => b.text.includes('📤'))), 'the held card', 2000)
    expect(bridge.got).toHaveLength(1)
    const card = rig.bot.of('sendMessage').find((c) => buttonsOf(c).some((b) => b.text.includes('📤')))
    const send = card === undefined ? undefined : buttonsOf(card).find((b) => b.text.includes('📤'))
    if (send?.callback_data === undefined) throw new Error('no send now button')
    ownerTap(rig.bot, thread, send.callback_data)
    await until(() => bridge.got.length === 2)
    expect(bridge.got[1]).toEqual({ type: 'inbound', text: 'second while busy' })
  })
})

async function launchedSuccessor(rig: AgentRig, tag: string): Promise<void> {
  seedTranscript(rig.transcript(CWD, SID2), [userLine('note', CWD)])
  await rig.bridge(tag, CWD, 5151, { name: 'base 2' })
  await rig.hook({
    tag,
    pid: 5151,
    session_id: SID2,
    cwd: CWD,
    transcript_path: rig.transcript(CWD, SID2),
    hook_event_name: 'SessionStart',
    source: 'startup',
  })
}

eachStore('a rollover closes the old topic and the successor gets its own topic named base 2', async (env) => {
  const holder: { launched?: Promise<void>; rig?: AgentRig } = {}
  const bot = fakeBot()
  const w = await world(env, { adapters: [telegram(bot)] })
  try {
    const rig = await w.agent('MacBook', {
      rollover: { thresholdTokens: 1_000_000, helloTimeoutMs: 5000 },
      onLaunch: (tag) => {
        if (holder.rig !== undefined) holder.launched = launchedSuccessor(holder.rig, tag)
      },
    })
    holder.rig = rig
    const { bridge, thread, base, path } = await startTopic({ w, bot, rig })
    appendTranscript(path, [heavyLine(CWD, 2_000_000)])
    await rig.hook({ ...base, hook_event_name: 'Stop' })
    const notePath = join(rig.home, 'handoff', 't1.md')
    mkdirSync(join(rig.home, 'handoff'), { recursive: true })
    writeFileSync(notePath, 'where things stand')
    bridge.ws.send(JSON.stringify({ type: 'handoff', id: 'h1', notePath }))
    await until(async () => (await w.conversations()).filter((c) => c.kind === 'session').length === 2)
    await holder.launched
    appendTranscript(rig.transcript(CWD, SID2), [assistantLine('continuing in the new session', CWD)])
    await rig.hook({ tag: 't1', pid: 5151, session_id: SID2, cwd: CWD, transcript_path: rig.transcript(CWD, SID2), hook_event_name: 'Stop' })
    await waitFor(() => bot.of('closeForumTopic').length === 1, 'the old topic closing', 2000)
    expect(bot.of('closeForumTopic')[0]?.params.message_thread_id).toBe(thread)
    await waitFor(() => bot.of('createForumTopic').length === 3, 'the successor topic', 2000)
    expect(String(bot.of('createForumTopic')[2]?.params.name)).toContain('base 2')
    expect(String(bot.of('createForumTopic')[1]?.params.name)).not.toContain('base 2')
  } finally {
    await w.stop()
    await bot.stop()
    cleanupDirs()
  }
})

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
  const { port } = probe
  await probe.stop(true)
  if (port === undefined) throw new Error('no port')
  return port
}

function messageIdOf(bot: FakeBot, call: BotCall): number {
  const sends = bot.calls.filter((c) => c.method === 'sendMessage' || c.method === 'sendDocument' || c.method === 'sendPhoto')
  return 1001 + sends.indexOf(call)
}

eachStore('after a core restart the same dashboard and question messages are edited and no update is handled twice', async (env) => {
  const bot = fakeBot()
  const port = await freePort()
  const w = await world(env, { adapters: [telegram(bot)], config: { port } })
  let second: ReturnType<typeof createCore> | undefined
  try {
    const rig = await w.agent('MacBook', { favorites: [{ label: 'demo', path: CWD }] })
    const { bridge, thread } = await startTopic({ w, bot, rig })
    await w.act({ type: 'repo.add', machineId: rig.config.machineId, label: 'tools', repo: 'github.com/example/tools' })
    await waitFor(() => bot.of('pinChatMessage').length === 1, 'the pinned dashboard', 2000)
    ownerText(bot, thread, 'run the tests')
    await until(() => bridge.got.length === 1)
    bridge.ws.send(JSON.stringify({ type: 'permission_request', request_id: 'perm1', tool_name: 'Bash', description: 'bun test', input_preview: 'bun test' }))
    await waitFor(() => sentWith(bot, 'bun test') !== undefined, 'the permission card', 2000)
    const card = sentWith(bot, 'bun test')
    const pins = bot.of('pinChatMessage')
    if (card === undefined || pins.length !== 1) throw new Error('no card or dashboard')
    const cardId = messageIdOf(bot, card)
    const dashboardId = Number(pins[0]?.params.message_id)
    const allow = buttonsOf(card).find((b) => b.callback_data?.startsWith('b:') === true)
    if (allow?.callback_data === undefined) throw new Error('no button')
    const sentBefore = bot.of('sendMessage').length
    await w.core.stop()
    const pollsBefore = bot.of('getUpdates').length
    const lastOffset = Math.max(...bot.of('getUpdates').map((c) => Number(c.params.offset ?? 0)))
    const watcher = new FakeAdapter('fake')
    second = createCore({ home: env.home, config: hubConfig(env, { port }), adapters: [watcher, telegram(bot)] })
    await second.start()
    await waitFor(() => bot.of('editMessageText').some((c) => Number(c.params.message_id) === dashboardId), 'dashboard edit', 2000)
    await until(async () => (await watcher.ctx?.dashboard())?.machines.some((m) => m.online) === true)
    ownerTap(bot, thread, allow.callback_data)
    await until(() => bridge.got.some((m) => m.type === 'verdict'))
    await waitFor(() => bot.of('editMessageText').some((c) => Number(c.params.message_id) === cardId), 'the card edited in place', 2000)
    expect(bot.of('sendMessage').filter((c) => textOf(c).includes('bun test'))).toHaveLength(1)
    expect(bot.of('pinChatMessage')).toHaveLength(1)
    expect(bot.of('createForumTopic')).toHaveLength(2)
    expect(bot.of('sendMessage').length).toBeLessThanOrEqual(sentBefore + 2)
    expect(bridge.got.filter((m) => m.type === 'inbound')).toHaveLength(1)
    expect(lastOffset).toBeGreaterThan(0)
    expect(Number(bot.of('getUpdates')[pollsBefore]?.params.offset)).toBe(lastOffset)
  } finally {
    await second?.stop()
    await w.stop().catch(() => undefined)
    await bot.stop()
    cleanupDirs()
  }
})

eachStore('a fresh hub gets exactly one control topic with one pinned dashboard and a restart adds neither', async (env) => {
  const bot = fakeBot()
  const port = await freePort()
  const w = await world(env, { adapters: [telegram(bot)], config: { port } })
  let second: ReturnType<typeof createCore> | undefined
  try {
    await waitFor(() => bot.of('pinChatMessage').length === 1, 'the pinned dashboard', 2000)
    expect(bot.of('createForumTopic')).toHaveLength(1)
    expect(String(bot.of('createForumTopic')[0]?.params.name)).toContain('🎛')
    await w.core.stop()
    second = createCore({ home: env.home, config: hubConfig(env, { port }), adapters: [new FakeAdapter('fake'), telegram(bot)] })
    await second.start()
    await Bun.sleep(300)
    expect(bot.of('createForumTopic')).toHaveLength(1)
    expect(bot.of('pinChatMessage')).toHaveLength(1)
  } finally {
    await second?.stop()
    await w.stop().catch(() => undefined)
    await bot.stop()
    cleanupDirs()
  }
})
