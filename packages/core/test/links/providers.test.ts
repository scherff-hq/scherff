import { describe, expect, test } from 'bun:test'
import type { ProviderInfo } from '@scherff/protocol'
import { createProviderLookup } from '../../src/index'
import { until } from '../support/helpers'
import { agentFor, newLinks } from '../support/links'
import { CLAUDE_PROVIDER } from '../support/ws'

const ALL_ON = {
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
  login: true,
}

const GEMINI: ProviderInfo = { id: 'gemini', label: 'Gemini CLI', capabilities: ALL_ON }

describe('provider lookup', () => {
  test('claude is full from core table whatever the agent declared, and gemini is clamped to what the ACP backend can honour', () => {
    const weak: ProviderInfo = { id: 'claude', label: 'whatever', capabilities: { ...ALL_ON, accounts: false, terminal: false } }
    const lookup = createProviderLookup(() => [weak, GEMINI])
    expect(lookup.providersOf('mac').map((p) => [p.id, p.label])).toEqual([
      ['claude', 'Claude'],
      ['gemini', 'Gemini CLI'],
    ])
    expect(lookup.capabilitiesOf('mac', 'claude')).toEqual(CLAUDE_PROVIDER.capabilities)
    expect(lookup.capabilitiesOf('mac', 'gemini')).toEqual({
      accounts: true,
      usage: true,
      context: true,
      handoff: false,
      rollover: true,
      compact: false,
      terminal: false,
      resume: true,
      pastSessions: true,
      subagents: false,
      login: true,
    })
  })

  test('an undeclared provider has no capabilities, cannot launch and is labelled by its id', () => {
    const lookup = createProviderLookup(() => [CLAUDE_PROVIDER])
    expect(Object.values(lookup.capabilitiesOf('mac', 'codex')).some(Boolean)).toBe(false)
    expect(lookup.canLaunch('mac', 'codex')).toBe(false)
    expect(lookup.canLaunch('mac', 'claude')).toBe(true)
    expect(lookup.providerLabel('mac', 'codex')).toBe('codex')
    expect(lookup.providerLabel('mac', 'claude')).toBe('Claude')
  })

  test('a duplicate declaration keeps the first and a machine that does not declare claude cannot launch it', () => {
    const lookup = createProviderLookup(() => [GEMINI, { ...GEMINI, label: 'Second' }])
    expect(lookup.providersOf('mac')).toHaveLength(1)
    expect(lookup.providerLabel('mac', 'gemini')).toBe('Gemini CLI')
    expect(lookup.canLaunch('mac', 'claude')).toBe(false)
  })
})

describe('links providers', () => {
  test('the providers of a machine come from its hello and are empty offline, claude keeps its flags offline', () => {
    const { links } = newLinks()
    expect(links.providersOf('mac')).toEqual([])
    expect(links.canLaunch('mac', 'claude')).toBe(false)
    links.connect(agentFor('mac', { providers: [CLAUDE_PROVIDER, GEMINI] }).conn)
    expect(links.providersOf('mac').map((p) => p.id)).toEqual(['claude', 'gemini'])
    expect(links.canLaunch('mac', 'gemini')).toBe(true)
    expect(links.capabilitiesOf('mac', 'gemini').terminal).toBe(false)
    expect(links.providerLabel('mac', 'gemini')).toBe('Gemini CLI')
    expect(links.canLaunch('srv', 'gemini')).toBe(false)
    expect(links.capabilitiesOf('srv', 'claude').terminal).toBe(true)
  })

  test('the last declared label of a provider stays after the machine goes offline and for a machine seen before', () => {
    const { links } = newLinks()
    const agent = agentFor('mac', { providers: [CLAUDE_PROVIDER, GEMINI] })
    links.connect(agent.conn)
    agent.side.close()
    expect(links.isOnline('mac')).toBe(false)
    expect(links.providersOf('mac')).toEqual([])
    expect(links.providerLabel('mac', 'gemini')).toBe('Gemini CLI')
    expect(links.providerLabelsOf('mac')).toEqual({ claude: 'Claude', gemini: 'Gemini CLI' })
    expect(links.providerLabel('mac', 'unseen')).toBe('unseen')
  })

  test('an accounts message with providers replaces the declared providers and the installable list, one without keeps them', async () => {
    const { links } = newLinks()
    const agent = agentFor('mac', { providers: [CLAUDE_PROVIDER], installable: [{ id: 'gemini', label: 'Gemini CLI' }] })
    links.connect(agent.conn)
    expect(links.installableOf('mac')).toEqual([{ id: 'gemini', label: 'Gemini CLI' }])
    const seen: number[] = []
    links.onMessage('accounts', () => seen.push(1))
    agent.send({ type: 'accounts', accounts: [] })
    await until(() => seen.length === 1)
    expect(links.installableOf('mac')).toEqual([{ id: 'gemini', label: 'Gemini CLI' }])
    expect(links.providersOf('mac').map((p) => p.id)).toEqual(['claude'])
    agent.send({ type: 'accounts', accounts: [], providers: [CLAUDE_PROVIDER, GEMINI], installable: [] })
    await until(() => links.installableOf('mac').length === 0)
    expect(links.providersOf('mac').map((p) => p.id)).toEqual(['claude', 'gemini'])
    expect(links.providerLabelsOf('mac')).toEqual({ claude: 'Claude', gemini: 'Gemini CLI' })
  })

  test('an agent that never sends the field has nothing installable, and so has an offline machine', () => {
    const { links } = newLinks()
    expect(links.installableOf('mac')).toEqual([])
    links.connect(agentFor('mac').conn)
    expect(links.installableOf('mac')).toEqual([])
  })
})
