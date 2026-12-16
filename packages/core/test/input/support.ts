import type { CommandHandlers, SessionInfo } from '@scherff/protocol'
import type { Message, Ulid } from '@scherff/sdk'
import { createInput } from '../../src/index'
import type { Clock, Input, QueueConfig } from '../../src/index'
import { flowRig } from '../flow/support'
import type { FlowRig, Grace } from '../flow/support'
import { until } from '../support/helpers'
import type { Agent } from '../support/links'
import type { StoreEnv } from '../support/stores'

interface Command {
  name: string
  args: Record<string, unknown>
}

export interface InputRig extends FlowRig {
  input: Input
  commands(machineId: string, name?: string): Command[]
  start(machineId: string, sessions: SessionInfo[], handlers?: CommandHandlers): Promise<Agent>
  conversation(key: string): Ulid
  all(key: string): Promise<Message[]>
  send(key: string, text: string, origin?: string): ReturnType<Input['intents']['userMessage']>
  busy(key: string): void
}

export interface InputRigOptions {
  queue?: Partial<QueueConfig>
  machines?: { id: string; name: string }[]
  termIdleMs?: number
  clock?: Clock
  grace?: Grace
}

export const defaults: CommandHandlers = {
  inbound: () => undefined,
  filePut: (a) => (a.done === true ? { path: '/inbox/saved-file.png' } : {}),
  terminal: () => ({ ok: true, screen: 'screen text' }),
  close: () => ({ closed: true }),
  resume: () => undefined,
  subagents: () => undefined,
  fileDone: () => ({}),
  termOpen: () => ({ cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'S' }),
  termInput: () => ({ ok: true }),
  termClose: () => undefined,
}

export async function inputRig(env: StoreEnv, options: InputRigOptions = {}): Promise<InputRig> {
  const r = await flowRig(env, options.machines, options.grace)
  const input = await createInput({
    store: r.store,
    records: r.records,
    directory: r.directory,
    bus: r.bus,
    clock: options.clock ?? env.clock,
    queue: { maxEntries: 10, previewChars: 80, ...options.queue },
    flow: r.flow,
    links: r.links,
    machines: () => Promise.resolve(r.machines),
    log: () => (e) => r.logged.push(e),
    ...(options.termIdleMs === undefined ? {} : { termIdleMs: options.termIdleMs }),
  })
  input.attach()
  const conversation = (key: string): Ulid => {
    const id = r.session(key).conversationId
    if (id === undefined) throw new Error(`no conversation for ${key}`)
    return id
  }
  return {
    ...r,
    input,
    conversation,
    commands: (machineId, name) =>
      (r.agents[machineId]?.received ?? [])
        .filter((m): m is { type: 'command'; name: string; args: Record<string, unknown> } => (m as { type: string }).type === 'command')
        .filter((m) => name === undefined || m.name === name)
        .map((m) => ({ name: m.name, args: m.args })),
    async start(machineId, sessions, handlers = {}) {
      const agent = r.connect(machineId, sessions, {}, { ...defaults, ...handlers })
      await until(() => sessions.every((s) => r.directory.get(`${s.tag}@${machineId}`)?.conversationId !== undefined))
      return agent
    },
    all: async (key) => r.store.messages.page(conversation(key), { limit: 200 }),
    send: (key, text, origin = 'web') => input.intents.userMessage({ type: 'userMessage', conversationId: conversation(key), text }, origin),
    busy: (key) => {
      r.directory.markBusy(key)
    },
  }
}

export interface ManualClock extends Clock {
  advance(ms: number): void
}

export function manualClock(start = 1_700_000_000_000): ManualClock {
  let now = start
  let next = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    setTimeout(fn, ms) {
      next += 1
      timers.set(next, { at: now + ms, fn })
      return next
    },
    clearTimeout(handle) {
      timers.delete(handle as number)
    },
    advance(ms) {
      now += ms
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue
        timers.delete(id)
        timer.fn()
      }
    },
  }
}
