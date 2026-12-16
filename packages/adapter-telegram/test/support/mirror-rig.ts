import { cleanRigs, conversation, fakeCore, message, ulid } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'
import type { Block, Conversation, Message } from '@scherff/sdk'
import { createAdapter } from '../../src/index'
import type { AdapterTuning } from '../../src/index'
import { FAKE_TOKEN, fakeBot } from './fake-bot'
import type { FakeBot } from './fake-bot'

interface Sleeper {
  sleep(ms: number): Promise<void>
  asked: number[]
  release(): void
}

export interface MirrorRig {
  core: FakeCore
  bot: FakeBot
  clock: { now: number }
  sleeper: Sleeper
  restart(): Promise<void>
  stop(): Promise<void>
}

const rigs: MirrorRig[] = []

export async function cleanMirrorRigs(): Promise<void> {
  for (const rig of rigs.splice(0)) await rig.stop()
  cleanRigs()
}

function sleeper(): Sleeper {
  let waiting: (() => void)[] = []
  const asked: number[] = []
  return {
    asked,
    sleep(ms) {
      asked.push(ms)
      return new Promise<void>((resolve) => {
        waiting.push(resolve)
      })
    },
    release() {
      const now = waiting
      waiting = []
      for (const resolve of now) resolve()
    },
  }
}

export async function mirrorRig(
  extra: Partial<AdapterTuning> = {},
  prepare?: (core: FakeCore) => void,
  options: Record<string, unknown> = {},
): Promise<MirrorRig> {
  const core = fakeCore()
  prepare?.(core)
  const bot = fakeBot()
  const clock = { now: 1_000_000 }
  const wake = sleeper()
  const build = () =>
    createAdapter(
      { token: FAKE_TOKEN, chatId: -100, ownerId: 1, apiBase: bot.url, ...options },
      { pollSeconds: 1, now: () => clock.now, sleep: (ms) => wake.sleep(ms), ...extra },
    )
  let adapter = build()
  await adapter.start(core.ctx)
  const rig: MirrorRig = {
    core,
    bot,
    clock,
    sleeper: wake,
    async restart() {
      await adapter.stop()
      adapter = build()
      await adapter.start(core.ctx)
      await Bun.sleep(5)
    },
    async stop() {
      await adapter.stop()
      await bot.stop()
    },
  }
  rigs.push(rig)
  await Bun.sleep(5)
  return rig
}

export async function threaded(core: FakeCore, n: number, thread = 600 + n, extra: Partial<Conversation> = {}): Promise<Conversation> {
  const c = conversation(n, { title: `Chat ${String(n)}`, cwd: '/w/app', ...extra })
  core.conversations.push(c)
  await core.ctx.refs.put('conversation', c.id, String(thread))
  return c
}

export function reply(n: number, c: Conversation, blocks: Block[], extra: Partial<Message> = {}): Message {
  return { ...message(n, c.id), author: { kind: 'session' }, blocks, ...extra }
}

export function text(n: number, c: Conversation, body: string, extra: Partial<Message> = {}): Message {
  return reply(n, c, [{ type: 'markdown', text: body }], extra)
}

export { ulid }
