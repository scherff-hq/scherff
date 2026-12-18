import { expect, test } from 'bun:test'
import { applyBoot, commandAction, commandInsert, commandsFor, createState } from '../../src'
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

function live(capabilities: typeof CAPS = CAPS) {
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

const names = (state: ReturnType<typeof createState>, query = '/'): string[] => commandsFor(state, ulid(CONV), query).map((command) => command.name)

test('a live session offers the agents and close commands the core can perform', () => {
  expect(names(live())).toEqual(['/ajanlar', '/agents', '/kapat', '/alarm'])
})

test('the agents commands follow the subagents capability', () => {
  expect(names(live({ ...CAPS, subagents: false }))).toEqual(['/kapat', '/alarm'])
})

test('a conversation without a live session offers only the alarm command', () => {
  expect(names(createState())).toEqual(['/alarm'])
})

test('the list filters by the typed prefix', () => {
  expect(names(live(), '/a')).toEqual(['/ajanlar', '/agents', '/alarm'])
  expect(names(live(), '/K')).toEqual(['/kapat'])
  expect(names(live(), '/zzz')).toEqual([])
})

test('each command maps to the exact action', () => {
  const id = ulid(CONV)
  expect(commandAction('/kapat', id)).toEqual({ type: 'session.close', conversationId: id, confirm: false })
  expect(commandAction('/ajanlar', id)).toEqual({ type: 'session.subagents', conversationId: id })
  expect(commandAction('/agents', id)).toEqual({ type: 'session.subagents', conversationId: id })
})

test('/alarm inserts text and has no action', () => {
  const id = ulid(CONV)
  expect(commandAction('/alarm', id)).toBeUndefined()
  expect(commandInsert('/alarm')).toBe('/alarm ')
  expect(commandInsert('/kapat')).toBeUndefined()
  expect(commandInsert('/zzz')).toBeUndefined()
})

test('a session whose machine is off offers only the text commands', () => {
  const state = live()
  const entry = state.dashboard?.sessions[0]
  if (entry !== undefined) entry.offline = true
  expect(names(state)).toEqual(['/alarm'])
})
