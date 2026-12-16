import { expect } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createAdapter as createTelegram } from '@scherff/adapter-telegram'
import { createAdapter as createWeb } from '@scherff/adapter-web'
import { bootSchema, messagesResponseSchema } from '@scherff/adapter-web/api'
import type { Adapter, Message } from '@scherff/sdk'
import { runCli } from '../../packages/adapter-web/src/cli'
import { spawnChild } from '../../packages/agent/src/acp/spawn'
import type { SpawnChild, SpawnOptions } from '../../packages/agent/src/acp/types'
import { FAKE_TOKEN, fakeBot, waitFor } from '../../packages/adapter-telegram/test/support/fake-bot'
import type { BotCall, FakeBot } from '../../packages/adapter-telegram/test/support/fake-bot'
import { fakeAcp, trackSpawns } from '../../packages/agent/test/support/acp'
import type { FakeAcp, FakeScript, TrackedSpawn } from '../../packages/agent/test/support/acp'
import { cleanupDirs, shortDir } from '../../packages/agent/test/support/sessions'
import { until } from '../../packages/core/test/support/helpers'
import type { StoreEnv } from '../../packages/core/test/support/stores'
import { startAgent, world } from './support'
import type { AgentOptions, AgentRig, World } from './support'

const CHAT = -100
const OWNER = 1
export const CONTROL_THREAD = 501
const ORIGIN = 'http://127.0.0.1'
const PASSWORD = 'correct horse battery staple'

let nextId = 20_000

export function ownerText(bot: FakeBot, thread: number, text: string): number {
  const id = ++nextId
  bot.push({ message: { message_id: id, from: { id: OWNER }, chat: { id: CHAT }, message_thread_id: thread, text } })
  return id
}

export function textOf(call: BotCall): string {
  return typeof call.params.text === 'string' ? call.params.text : ''
}

export function buttonsOf(call: BotCall): { text: string; callback_data?: string; url?: string }[] {
  const markup = call.params.reply_markup
  if (typeof markup !== 'object' || markup === null) return []
  const rows: unknown = Reflect.get(markup, 'inline_keyboard')
  return Array.isArray(rows) ? (rows.flat() as { text: string; callback_data?: string; url?: string }[]) : []
}

export function sentWith(bot: FakeBot, needle: string): BotCall | undefined {
  return bot.of('sendMessage').find((call) => textOf(call).includes(needle))
}

export function everyText(bot: FakeBot): string[] {
  return bot.calls.filter((call) => call.method === 'sendMessage' || call.method === 'editMessageText').map(textOf)
}

export function threadOf(call: BotCall): number {
  return Number(call.params.message_thread_id)
}

interface Shot {
  messageId: number
  call: BotCall
}

function shots(bot: FakeBot): Shot[] {
  const sends = bot.calls.filter((call) => call.method === 'sendMessage' || call.method === 'sendDocument' || call.method === 'sendPhoto')
  const out: Shot[] = []
  for (const call of bot.calls) {
    if (call.method === 'sendMessage') out.push({ messageId: 1001 + sends.indexOf(call), call })
    else if (call.method === 'editMessageText') out.push({ messageId: Number(call.params.message_id), call })
  }
  return out
}

function latestButton(bot: FakeBot, label: string): { shot: Shot; data: string } | undefined {
  for (const shot of shots(bot).reverse()) {
    const hit = buttonsOf(shot.call).find((button) => button.text === label)
    if (hit?.callback_data !== undefined) return { shot, data: hit.callback_data }
  }
  return undefined
}

export async function press(bot: FakeBot, thread: number, label: string): Promise<void> {
  let found: ReturnType<typeof latestButton>
  await waitFor(
    () => {
      found = latestButton(bot, label)
      return found !== undefined
    },
    `the button ${label}`,
    6000,
  )
  if (found === undefined) throw new Error(`no button ${label}`)
  bot.push({
    callback_query: {
      id: `cb-${String(++nextId)}`,
      from: { id: OWNER },
      data: found.data,
      message: { message_id: found.shot.messageId, chat: { id: CHAT }, message_thread_id: thread },
    },
  })
}

const topicOf = (bot: FakeBot, needle: string): number | undefined => {
  const index = bot.of('createForumTopic').findIndex((call) => String(call.params.name).includes(needle))
  return index < 0 ? undefined : CONTROL_THREAD + index
}

interface Web {
  adapter: Adapter
  base(): string
}

function webAdapter(): Web {
  const inner = createWeb({ port: 0, publicOrigin: ORIGIN, otaAdminPort: 0 })
  let port = 0
  return {
    adapter: {
      id: 'web',
      start: (ctx) =>
        inner.start({
          ...ctx,
          log: (entry) => {
            const logged = entry.data?.port
            if (entry.message === 'web adapter listening' && typeof logged === 'number') port = logged
            ctx.log(entry)
          },
        }),
      stop: () => inner.stop(),
    },
    base: () => `http://127.0.0.1:${String(port)}`,
  }
}

async function signIn(base: string, home: string): Promise<string> {
  const lines: string[] = []
  const code = await runCli(
    ['password'],
    { SCHERFF_HUB_DIR: home },
    { out: (l) => lines.push(l), err: (l) => lines.push(l), readStdin: () => Promise.resolve(PASSWORD) },
  )
  expect(code).toBe(0)
  const response = await fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
    body: new URLSearchParams({ password: PASSWORD }).toString(),
  })
  expect(response.status).toBe(303)
  return (response.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
}

export interface Gem {
  w: World
  bot: FakeBot
  rig: AgentRig
  fake: FakeAcp
  spawns: TrackedSpawn
  spawned: SpawnOptions[]
  cwd: string
  base: string
  cookie: string
  boot(): Promise<ReturnType<typeof bootSchema.parse>>
  messagesOf(conversationId: string): Promise<Message[]>
  restartAgent(): Promise<AgentRig>
  conversationOf(sessionId: string): Promise<{ id: string; status: string }>
}

export interface GemOptions {
  provider?: Record<string, unknown>
  exec?: AgentOptions['exec']
  runtime?: AgentOptions['runtime']
  savedConfig?: boolean
}

function recordSpawns(spawn: SpawnChild, into: SpawnOptions[]): SpawnChild {
  return (cmd, spawnOptions) => {
    into.push(spawnOptions)
    return spawn(cmd, spawnOptions)
  }
}

export async function withGemini(env: StoreEnv, script: FakeScript, options: GemOptions, fn: (gem: Gem) => Promise<void>): Promise<void> {
  const bot = fakeBot()
  const web = webAdapter()
  const fake = fakeAcp(script)
  const spawns = trackSpawns(spawnChild)
  const spawned: SpawnOptions[] = []
  const cwd = shortDir()
  const telegram = createTelegram({ token: FAKE_TOKEN, chatId: CHAT, ownerId: OWNER, apiBase: bot.url }, { pollSeconds: 1 })
  const w = await world(env, { adapters: [telegram, web.adapter] })
  try {
    const base = web.base()
    const cookie = await signIn(base, env.home)
    const agentOptions = (): Omit<AgentOptions, 'id' | 'name' | 'token' | 'port'> => ({
      favorites: [{ label: 'demo', path: cwd }],
      config: { providers: [{ id: 'gemini', label: 'Gemini', cmd: fake.cmd, resume: true, ...options.provider }], acp: { flushMs: 1500, killMs: 400 } },
      runtime: { spawn: recordSpawns(spawns.spawn, spawned), ...options.runtime },
      ...(options.savedConfig === true ? { savedConfig: true } : {}),
      ...(options.exec === undefined ? {} : { exec: options.exec }),
    })
    let rig = await w.agent('MacBook', agentOptions())
    await until(async () => (await w.adapter.ctx?.dashboard())?.machines.some((m) => m.online && m.providers.some((p) => p.id === 'gemini')) === true)
    await waitFor(() => bot.of('pinChatMessage').length === 1, 'the pinned dashboard', 4000)
    const get = (path: string): Promise<Response> => fetch(`${base}${path}`, { headers: { cookie } })
    const gem: Gem = {
      w,
      bot,
      get rig() {
        return rig
      },
      fake,
      spawns,
      spawned,
      cwd,
      base,
      cookie,
      boot: async () => bootSchema.parse(await (await get('/api/boot')).json()),
      messagesOf: async (id) => messagesResponseSchema.parse(await (await get(`/api/messages?conversation=${id}`)).json()).messages,
      async restartAgent() {
        const old = rig
        await old.stop()
        rig = await startAgent({ id: old.config.machineId, name: 'MacBook', token: old.config.token, port: w.port, home: old.home, ...agentOptions() }, w.track)
        return rig
      },
      async conversationOf(sessionId) {
        let found: { id: string; status: string } | undefined
        await until(async () => {
          found = (await gem.boot()).conversations.find((c) => c.sessionId === sessionId)
          return found !== undefined
        })
        if (found === undefined) throw new Error('no conversation')
        return found
      },
    }
    await fn(gem)
  } finally {
    await w.stop()
    await bot.stop()
    cleanupDirs()
  }
}

export async function startFromWizard(gem: Gem, name: string): Promise<number> {
  const { bot } = gem
  await press(bot, CONTROL_THREAD, '➕ New session')
  await press(bot, CONTROL_THREAD, '📁 demo')
  await press(bot, CONTROL_THREAD, 'Gemini')
  ownerText(bot, CONTROL_THREAD, name)
  await press(bot, CONTROL_THREAD, `🟢 ${name}`)
  let thread: number | undefined
  await waitFor(
    () => {
      thread = topicOf(bot, `Gemini · ${name}`)
      return thread !== undefined
    },
    'the Gemini topic',
    8000,
  )
  if (thread === undefined) throw new Error('no topic')
  return thread
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

export function filesHolding(dirs: string[], secret: string): string[] {
  return dirs
    .flatMap((dir) => filesUnder(dir))
    .filter((path) => {
      try {
        return readFileSync(path, 'utf8').includes(secret)
      } catch {
        return false
      }
    })
}
