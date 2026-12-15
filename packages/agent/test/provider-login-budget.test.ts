import { describe, expect, test } from 'bun:test'
import { COMMAND_TIMEOUTS_MS } from '@scherff/protocol'
import { ProviderLogins } from '../src/acp/login'
import type { LoginAccounts } from '../src/acp/login-run'
import { providerConfigSchema } from '../src/index'
import { noop } from './support/sessions'
import { TimerClock } from './support/timer-clock'

const BUDGET_MS = COMMAND_TIMEOUTS_MS.providerLogin / 2

const provider = providerConfigSchema.parse({
  id: 'gemini',
  label: 'Gemini',
  cmd: ['x'],
  login: { cmd: ['x'], env: {}, urlPattern: 'u', codePrompt: 'c', successPattern: 's', failPattern: 'f', timeoutMs: 20_000 },
})

const after = <T>(clock: TimerClock, ms: number, value: T) =>
  new Promise<T>((resolve) => {
    clock.setTimeout(() => {
      resolve(value)
    }, ms)
  })

const never = () => new Promise<never>(noop)

const rig = (accounts: (clock: TimerClock) => Partial<LoginAccounts>) => {
  const clock = new TimerClock()
  const execs: string[][] = []
  const discarded: string[] = []
  const full: LoginAccounts = {
    create: never,
    register: () => 'saved',
    discard: (id) => {
      discarded.push(id)
      return Promise.resolve()
    },
    loginEnv: never,
    ...accounts(clock),
  }
  const logins = new ProviderLogins({
    providers: [provider],
    exec: (cmd) => {
      execs.push(cmd)
      return Promise.resolve({ code: 0, out: '' })
    },
    clock,
    prefix: 'p-',
    home: '/h',
    machine: 'm',
    pollMs: 25,
    send: () => true,
    onError: noop,
    accounts: full,
  })
  const outcome = { error: undefined as unknown, done: false }
  const add = () => {
    logins.start('gemini', { add: true }).then(
      () => {
        outcome.done = true
      },
      (e: unknown) => {
        outcome.error = e
        outcome.done = true
      },
    )
  }
  return { clock, execs, discarded, outcome, add }
}

describe('add-login preparation stays inside the command timeout', () => {
  test('a create that overruns fails the command at the budget, opens no pane and discards the late folder', async () => {
    const r = rig((clock) => ({ create: () => after(clock, COMMAND_TIMEOUTS_MS.providerLogin * 4, 'new1') }))
    r.add()
    await r.clock.advance(BUDGET_MS - 1)
    expect(r.outcome.done).toBe(false)
    await r.clock.advance(1)
    expect(r.outcome.done).toBe(true)
    expect(r.outcome.error).toMatchObject({ code: 'provider_failed' })
    expect(r.execs).toEqual([])
    expect(r.discarded).toEqual([])
    await r.clock.advance(COMMAND_TIMEOUTS_MS.providerLogin * 4)
    expect(r.discarded).toEqual(['new1'])
    expect(r.execs).toEqual([])
  })

  test('an env that overruns after the folder exists discards it at once', async () => {
    const r = rig(() => ({ create: () => Promise.resolve('new1') }))
    r.add()
    await r.clock.advance(BUDGET_MS)
    expect(r.outcome.error).toMatchObject({ code: 'provider_failed' })
    expect(r.discarded).toEqual(['new1'])
    expect(r.execs).toEqual([])
  })
})
