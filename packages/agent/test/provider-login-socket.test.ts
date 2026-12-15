import { describe, expect, test } from 'bun:test'
import { ProviderLogins } from '../src/acp/login'
import { providerConfigSchema, type ExecResult } from '../src/index'
import { TimerClock } from './support/timer-clock'

const PREFIX = 'sock-'
const SOCKET = `${PREFIX}login`

const provider = providerConfigSchema.parse({
  id: 'gemini',
  label: 'Gemini',
  cmd: ['x'],
  login: {
    cmd: ['login'],
    env: {},
    urlPattern: 'https://\\S+',
    codePrompt: 'code:',
    successPattern: 'ok',
    failPattern: 'bad',
    timeoutMs: 20_000,
  },
})

const setup = (sessions: string) => {
  const calls: string[][] = []
  const exec = (cmd: string[]): Promise<ExecResult> => {
    calls.push(cmd)
    return Promise.resolve({ code: 0, out: cmd.includes('list-sessions') ? sessions : '' })
  }
  const logins = new ProviderLogins({
    providers: [provider],
    exec,
    clock: new TimerClock(),
    prefix: PREFIX,
    home: '/tmp',
    machine: 'm',
    pollMs: 25,
    send: () => true,
    onError: () => undefined,
  })
  return { calls, logins }
}

const socketOf = (cmd: string[]): string | undefined => (cmd[1] === '-L' ? cmd[2] : undefined)

describe('provider login tmux server', () => {
  test('the login pane is created and killed on the dedicated socket', async () => {
    const { calls, logins } = setup('')
    await logins.start('gemini')
    await logins.stop()
    const tmuxCalls = calls.filter((cmd) => cmd[0] === 'tmux')
    expect(tmuxCalls.length).toBeGreaterThan(1)
    expect(tmuxCalls.map(socketOf)).toEqual(tmuxCalls.map(() => SOCKET))
  })

  test('startup cleanup removes leftover panes from the dedicated socket and from the default server', async () => {
    const { calls, logins } = setup(`${PREFIX}plogin-gemini\n${PREFIX}login-abcd1234\n`)
    await logins.cleanupOrphans()
    const kills = calls.filter((cmd) => cmd.includes('kill-session'))
    expect(kills).toEqual([
      ['tmux', '-L', SOCKET, 'kill-session', '-t', `=${PREFIX}plogin-gemini`],
      ['tmux', 'kill-session', '-t', `=${PREFIX}plogin-gemini`],
    ])
  })
})
