import { expect, test } from 'bun:test'
import { applyBoot, canRunInTerminal, codeRunLine, createState, runAction, runLineOf } from '../../src'
import { bootPayload, ulid } from '../support'

const CONV = 1

const CAPS = {
  accounts: true,
  usage: true,
  context: true,
  handoff: true,
  rollover: true,
  compact: true,
  terminal: true,
  resume: true,
  pastSessions: true,
  subagents: true,
  login: false,
}

function live(capabilities: typeof CAPS) {
  const state = createState()
  const payload = bootPayload()
  payload.dashboard = {
    ...payload.dashboard,
    sessions: [
      {
        conversationId: ulid(CONV),
        title: 'Conversation 1',
        status: 'idle',
        machineId: 'm1',
        machineName: 'mac',
        provider: 'claude',
        capabilities,
        actions: [],
      },
    ],
  }
  applyBoot(state, payload)
  return state
}

test('a message starting with an exclamation mark and a command is a run line', () => {
  expect(runLineOf('!ls -la')).toBe('!ls -la')
  expect(runLineOf('  ! ls  ')).toBe('! ls')
  expect(runLineOf('!')).toBeUndefined()
  expect(runLineOf('! ')).toBeUndefined()
  expect(runLineOf('hello !ls')).toBeUndefined()
})

test('a single line shell or unlabeled code block becomes a run line', () => {
  expect(codeRunLine('bash', 'npm test\n')).toBe('!npm test')
  expect(codeRunLine('Zsh', 'ls')).toBe('!ls')
  expect(codeRunLine('console', 'pwd')).toBe('!pwd')
  expect(codeRunLine('sh title="x"', 'pwd')).toBe('!pwd')
  expect(codeRunLine(undefined, 'pwd')).toBe('!pwd')
  expect(codeRunLine('', 'pwd')).toBe('!pwd')
})

test('other languages, empty code and multi line code have no run line', () => {
  expect(codeRunLine('ts', 'const a = 1')).toBeUndefined()
  expect(codeRunLine('bash', '  \n')).toBeUndefined()
  expect(codeRunLine('bash', 'cd a\nls')).toBeUndefined()
})

test('running follows the terminal capability of the session', () => {
  expect(canRunInTerminal(live(CAPS), ulid(CONV))).toBe(true)
  expect(canRunInTerminal(live({ ...CAPS, terminal: false }), ulid(CONV))).toBe(false)
  expect(canRunInTerminal(live(CAPS), ulid(2))).toBe(false)
  expect(canRunInTerminal(createState(), ulid(CONV))).toBe(false)
})

test('the run action types the line into the session terminal', () => {
  expect(runAction(ulid(CONV), '!ls')).toEqual({ type: 'session.terminal', conversationId: ulid(CONV), run: '!ls' })
})
