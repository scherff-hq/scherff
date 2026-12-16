import { expect, test } from 'bun:test'
import { bootPayload, conversation, rig } from './support'

const CAPS = {
  accounts: false,
  usage: false,
  context: true,
  handoff: false,
  rollover: false,
  compact: false,
  terminal: false,
  resume: true,
  pastSessions: true,
  subagents: false,
  login: false,
}

test('a row of a non-Claude conversation starts with the provider label and Claude rows are unchanged', () => {
  const dashboard = {
    ...bootPayload().dashboard,
    machines: [
      {
        id: 'm1',
        name: 'mac',
        online: true,
        favorites: [],
        accounts: {},
        providers: [
          { id: 'claude', label: 'Claude', capabilities: { ...CAPS, accounts: true } },
          { id: 'gemini', label: 'Gemini', capabilities: CAPS },
        ],
      },
    ],
  }
  const r = rig({
    conversations: [
      conversation(1, { title: 'Probe', provider: 'gemini', machineId: 'm1' }),
      conversation(2, { title: 'Fix', provider: 'claude', machineId: 'm1' }),
      conversation(3, { title: 'Old', machineId: 'm1' }),
    ],
    boot: { dashboard },
  })
  expect(r.rows()).toEqual(['Gemini · Probe', 'Fix', 'Old'])
})

test('an offline machine keeps the last known provider label in the row instead of the raw id', () => {
  const dashboard = {
    ...bootPayload().dashboard,
    machines: [{ id: 'm1', name: 'mac', online: false, favorites: [], accounts: {}, providers: [], providerLabels: { gemini: 'Gemini' } }],
  }
  const r = rig({ conversations: [conversation(1, { title: 'Probe', provider: 'gemini', machineId: 'm1' })], boot: { dashboard } })
  expect(r.rows()).toEqual(['Gemini · Probe'])
})
