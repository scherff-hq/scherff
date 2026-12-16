import { describe, expect, test } from 'bun:test'
import { PLUGIN_PAYLOAD_MAX_BYTES } from '@scherff/protocol'
import { noop, rejection, until } from '../support/helpers'
import { agentFor, newLinks } from '../support/links'

const silent = new Promise<never>(noop)

function commandsOf(received: unknown[], name: string): unknown[] {
  return received.filter((m) => (m as { type: string; name?: string }).type === 'command' && (m as { name?: string }).name === name)
}

async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20))
}

describe('links', () => {
  test('a connected machine is online with the accounts and favorites of its hello', () => {
    const { links } = newLinks()
    expect(links.isOnline('mac')).toBe(false)
    const mac = agentFor('mac', { accounts: [{ id: 'default', isDefault: true }], favorites: [{ label: 'demo', path: '/a/demo' }] })
    links.connect(mac.conn)
    expect(links.isOnline('mac')).toBe(true)
    expect(links.accounts('mac', 'claude')).toEqual([{ provider: 'claude', id: 'default', isDefault: true }])
    expect(links.favorites('mac')).toEqual([{ label: 'demo', path: '/a/demo' }])
  })

  test('whenReady resolves at once for an online machine and on connect for an offline one', async () => {
    const { links } = newLinks()
    links.connect(agentFor('mac').conn)
    await links.whenReady('mac')
    let ready = false
    const waiting = links.whenReady('srv').then(() => {
      ready = true
    })
    await tick()
    expect(ready).toBe(false)
    links.connect(agentFor('srv').conn)
    await waiting
    expect(ready).toBe(true)
  })

  test('memory status is dropped when the machine goes', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac', { memory: true })
    links.connect(mac.conn)
    const status = {
      state: 'synced' as const,
      folder: '/f',
      conflictPaths: [],
      secretPaths: [],
      missingShared: [],
      blockedPaths: [],
      blockers: [],
      skillBlockers: [],
    }
    mac.send({ type: 'memoryStatus', status })
    await until(() => links.memoryOf('mac') !== undefined)
    expect(links.memoryOf('mac')).toEqual(status)
    expect(links.supportsMemory('mac')).toBe(true)
    mac.side.close()
    await until(() => !links.isOnline('mac'))
    expect(links.memoryOf('mac')).toBeUndefined()
  })

  test('stopping the links rejects every machine still being waited for', async () => {
    const { links } = newLinks()
    const waiting = rejection(links.whenReady('srv'))
    links.stop()
    expect((await waiting).message).toBe('links stopped')
  })

  test('accounts, usage and favorites messages replace the machine state', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    links.connect(mac.conn)
    mac.send({
      type: 'accounts',
      accounts: [
        { id: 'default', isDefault: true },
        { id: 'ab12cd34', email: 'w@x', isDefault: false },
      ],
    })
    mac.send({ type: 'usage', entries: [{ accountId: 'default', usage: { fiveHour: { utilization: 5 } } }, { accountId: 'ab12cd34' }] })
    mac.send({ type: 'favorites', favorites: [{ label: 'blog', path: '/srv/blog', repo: 'https://github.com/o/blog' }] })
    await until(() => links.favorites('mac').length === 1)
    expect(links.accounts('mac', 'claude').map((a) => a.id)).toEqual(['default', 'ab12cd34'])
    expect(links.usage('mac', 'claude').get('default')).toEqual({ fiveHour: { utilization: 5 } })
    expect(links.usage('mac', 'claude').has('ab12cd34')).toBe(true)
    expect(links.usage('mac', 'claude').get('ab12cd34')).toBeUndefined()
    mac.send({ type: 'usage', entries: [] })
    await until(() => links.usage('mac', 'claude').size === 0)
  })

  test('per-provider usage maps', async () => {
    const { links } = newLinks()
    const claudeUsage = { fiveHour: { utilization: 5 } }
    const geminiUsage = { limits: [{ id: 'gemini-weekly', label: 'Gemini Models', window: 'weekly' as const, utilization: 40 }] }
    const mac = agentFor('mac', {
      accounts: [{ id: 'default', isDefault: true }],
      providerAccounts: [{ provider: 'gemini', id: 'default', isDefault: true, loggedIn: false }],
    })
    links.connect(mac.conn)
    mac.send({
      type: 'usage',
      entries: [{ accountId: 'default', usage: claudeUsage }],
      providerEntries: [{ provider: 'gemini', accountId: 'default', usage: geminiUsage }],
    })
    await until(() => links.usage('mac', 'gemini').size === 1)
    expect(links.usage('mac', 'claude').get('default')).toEqual(claudeUsage)
    expect(links.usage('mac', 'gemini').get('default')).toEqual(geminiUsage)
    expect(links.accounts('mac', 'gemini')).toEqual([{ provider: 'gemini', id: 'default', isDefault: true, loggedIn: false }])
    expect(links.accounts('mac', 'claude')[0]?.provider).toBe('claude')
  })

  test('an old agent without providerAccounts lists nothing for gemini', () => {
    const { links } = newLinks()
    links.connect(agentFor('mac', { accounts: [{ id: 'default', isDefault: true }] }).conn)
    expect(links.accounts('mac', 'gemini')).toEqual([])
  })

  test('accounts and usage of another provider are empty', () => {
    const { links } = newLinks()
    links.connect(agentFor('mac', { accounts: [{ id: 'default', isDefault: true }] }).conn)
    expect(links.accounts('mac', 'unknown-provider')).toEqual([])
    expect(links.usage('mac', 'unknown-provider').size).toBe(0)
  })

  test('an unknown machine has no accounts, usage or favorites', () => {
    const { links } = newLinks()
    expect(links.accounts('x', 'claude')).toEqual([])
    expect(links.usage('x', 'claude').size).toBe(0)
    expect(links.favorites('x')).toEqual([])
  })

  test('onMessage hands every other message to its subscribers after the state is updated', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    const seen: string[] = []
    links.onMessage('accounts', (machineId, msg) => {
      seen.push(`${machineId}:${String(msg.accounts.length)}:${String(links.accounts(machineId, 'claude').length)}`)
    })
    const stop = links.onMessage('rollover', (machineId, msg) => {
      seen.push(`${machineId}:${msg.tag}`)
    })
    links.connect(mac.conn)
    mac.send({ type: 'accounts', accounts: [{ id: 'default', isDefault: true }] })
    mac.send({ type: 'rollover', tag: 't1', toTitle: 'next' })
    await until(() => seen.length === 2)
    expect(seen).toEqual(['mac:1:1', 'mac:t1'])
    stop()
    mac.send({ type: 'rollover', tag: 't2', toTitle: 'next' })
    await tick()
    expect(seen).toHaveLength(2)
  })

  test('a subscriber that throws is logged and the others still run', async () => {
    const { links, logged } = newLinks()
    const mac = agentFor('mac')
    let second = 0
    links.onMessage('accounts', () => {
      throw new Error('boom')
    })
    links.onMessage('accounts', () => {
      second++
    })
    links.connect(mac.conn)
    mac.send({ type: 'accounts', accounts: [] })
    await until(() => second === 1)
    expect(logged).toHaveLength(1)
  })

  test('onMessage hello fires on connect with the hello of the connection', () => {
    const { links } = newLinks()
    const names: string[] = []
    links.onMessage('hello', (machineId, msg) => {
      names.push(`${machineId}:${msg.name}`)
    })
    links.connect(agentFor('mac', { name: 'MacBook' }).conn)
    expect(names).toEqual(['mac:MacBook'])
  })

  test('a closed link reports gone once and the machine is offline', () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    const gone: string[] = []
    links.onGone((machineId, reason) => gone.push(`${machineId}:${String(reason.code)}`))
    links.connect(mac.conn)
    mac.conn.close(4409, 'idle')
    expect(links.isOnline('mac')).toBe(false)
    expect(gone).toEqual(['mac:4409'])
    expect(links.accounts('mac', 'claude')).toEqual([])
  })

  test('a frame from a replaced link is ignored and its close is not a drop', async () => {
    const { links } = newLinks()
    const first = agentFor('mac')
    const second = agentFor('mac', { accounts: [{ id: 'new', isDefault: true }] })
    const gone: string[] = []
    const seen: string[] = []
    links.onGone((machineId) => gone.push(machineId))
    links.onMessage('accounts', (machineId, msg) => seen.push(`${machineId}:${msg.accounts.map((a) => a.id).join(',')}`))
    links.connect(first.conn)
    links.connect(second.conn)
    first.send({ type: 'accounts', accounts: [{ id: 'stale', isDefault: true }] })
    await tick()
    expect(links.accounts('mac', 'claude').map((a) => a.id)).toEqual(['new'])
    expect(seen).toEqual([])
    first.conn.close(4410, 'replaced')
    expect(gone).toEqual([])
    expect(links.isOnline('mac')).toBe(true)
  })

  test('a pending command of a replaced link fails closed', async () => {
    const { links } = newLinks()
    const first = agentFor('mac', {}, { stop: () => silent })
    links.connect(first.conn)
    const pending = rejection(links.command('mac', 'stop', { tag: 't1' }))
    await until(() => commandsOf(first.received, 'stop').length === 1)
    links.connect(agentFor('mac').conn)
    expect((await pending).message).toContain('closed')
  })
})

describe('hub commands', () => {
  test('a command returns the typed result of the agent', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac', {}, { stop: () => undefined })
    links.connect(mac.conn)
    await links.command('mac', 'stop', { tag: 't1' })
    expect(commandsOf(mac.received, 'stop')).toHaveLength(1)
  })

  test('only retryable commands are sent again after a timeout, inbound never', async () => {
    const { links } = newLinks({ rpcTimeoutMs: 30 })
    const mac = agentFor('mac', {}, { stop: () => silent, inbound: () => silent, resume: () => silent })
    links.connect(mac.conn)
    expect((await rejection(links.command('mac', 'stop', { tag: 't1' }))).message).toContain('no result')
    expect(commandsOf(mac.received, 'stop')).toHaveLength(2)
    expect((await rejection(links.command('mac', 'inbound', { tag: 't1', text: 'x' }))).message).toContain('no result')
    expect(commandsOf(mac.received, 'inbound')).toHaveLength(1)
    expect((await rejection(links.command('mac', 'resume', { cwd: '/x', provider: 'claude', sessionId: 's' }))).message).toContain('no result')
    expect(commandsOf(mac.received, 'resume')).toHaveLength(1)
  })

  test('a timed out command is not retried when the link is gone', async () => {
    const { links } = newLinks({ rpcTimeoutMs: 30 })
    const mac = agentFor('mac', {}, { stop: () => silent })
    links.connect(mac.conn)
    const pending = rejection(links.command('mac', 'stop', { tag: 't1' }))
    await until(() => commandsOf(mac.received, 'stop').length === 1)
    mac.conn.close(4409, 'idle')
    await pending
    expect(commandsOf(mac.received, 'stop')).toHaveLength(1)
  })

  test('commands to an offline machine fail without being sent', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    links.connect(mac.conn)
    expect((await rejection(links.command('srv', 'stop', { tag: 't1' }))).message).toContain('offline')
    await tick()
    expect(commandsOf(mac.received, 'stop')).toEqual([])
  })
})

describe('plugin envelope', () => {
  test('sendPlugin reaches the agent as a plugin message', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    links.connect(mac.conn)
    expect(links.sendPlugin('mac', 'notes', 'ping', { n: 1 })).toBe(true)
    await until(() => mac.received.length === 1)
    expect(mac.received[0]).toEqual({ type: 'plugin', plugin: 'notes', kind: 'ping', payload: { n: 1 } })
  })

  test('sendPlugin to an offline machine returns false', () => {
    const { links } = newLinks()
    expect(links.sendPlugin('mac', 'notes', 'ping', {})).toBe(false)
  })

  test('an oversize plugin payload is refused before send', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    links.connect(mac.conn)
    expect(links.sendPlugin('mac', 'notes', 'big', 'x'.repeat(PLUGIN_PAYLOAD_MAX_BYTES + 1))).toBe(false)
    expect(links.sendPlugin('mac', 'notes', 'ok', 'x'.repeat(PLUGIN_PAYLOAD_MAX_BYTES - 2))).toBe(true)
    await tick()
    expect(mac.received).toHaveLength(1)
  })

  test('an invalid plugin name or empty kind is refused before send', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    links.connect(mac.conn)
    expect(links.sendPlugin('mac', 'Bad Name', 'k', {})).toBe(false)
    expect(links.sendPlugin('mac', 'notes', '', {})).toBe(false)
    await tick()
    expect(mac.received).toEqual([])
  })

  test('messages from the agent go to the handlers of that plugin only', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    const got: string[] = []
    const other: string[] = []
    const off = links.onPlugin('notes', (machineId, kind, payload) => got.push(`${machineId}:${kind}:${JSON.stringify(payload)}`))
    links.onPlugin('other', (machineId, kind) => other.push(`${machineId}:${kind}`))
    links.connect(mac.conn)
    mac.send({ type: 'plugin', plugin: 'notes', kind: 'hi', payload: { a: 1 } })
    await until(() => got.length === 1)
    expect(got).toEqual(['mac:hi:{"a":1}'])
    expect(other).toEqual([])
    off()
    mac.send({ type: 'plugin', plugin: 'notes', kind: 'again', payload: null })
    await tick()
    expect(got).toHaveLength(1)
  })

  test('a plugin message with an unknown plugin name is dropped without any reply', async () => {
    const { links, logged } = newLinks()
    const mac = agentFor('mac')
    links.connect(mac.conn)
    mac.send({ type: 'plugin', plugin: 'ghost', kind: 'hi', payload: {} })
    await tick()
    expect(mac.received).toEqual([])
    expect(logged).toEqual([])
  })

  test('an agent error reply reaches whoever sent the plugin message', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    const errors: unknown[] = []
    links.onPlugin('notes', (machineId, kind, payload) => {
      if (kind === 'error') errors.push({ machineId, payload })
    })
    links.connect(mac.conn)
    links.sendPlugin('mac', 'notes', 'ping', {})
    mac.send({ type: 'plugin', plugin: 'notes', kind: 'error', payload: { code: 'unknown_plugin', params: { plugin: 'notes' } } })
    await until(() => errors.length === 1)
    expect(errors).toEqual([{ machineId: 'mac', payload: { code: 'unknown_plugin', params: { plugin: 'notes' } } }])
    expect(mac.received).toHaveLength(1)
  })

  test('a handler that throws is logged and the others still run', async () => {
    const { links, logged } = newLinks()
    const mac = agentFor('mac')
    let ran = 0
    links.onPlugin('notes', () => {
      throw new Error('boom')
    })
    links.onPlugin('notes', () => {
      ran++
    })
    links.connect(mac.conn)
    mac.send({ type: 'plugin', plugin: 'notes', kind: 'hi', payload: {} })
    await until(() => ran === 1)
    expect(logged).toHaveLength(1)
  })

  test('a plugin message from a replaced link is ignored', async () => {
    const { links } = newLinks()
    const first = agentFor('mac')
    const got: string[] = []
    links.onPlugin('notes', (_machineId, kind) => got.push(kind))
    links.connect(first.conn)
    links.connect(agentFor('mac').conn)
    first.send({ type: 'plugin', plugin: 'notes', kind: 'stale', payload: {} })
    await tick()
    expect(got).toEqual([])
  })
  test('hookReply reaches the agent of an online machine and fails for an offline one', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac')
    links.connect(mac.conn)
    expect(links.hookReply('mac', 'h1', { ok: true })).toBe(true)
    await until(() => mac.received.length === 1)
    expect(mac.received[0]).toEqual({ type: 'hookReply', hookId: 'h1', response: { ok: true } })
    expect(links.hookReply('srv', 'h2', {})).toBe(false)
  })

  test('the last known favorites of a machine stay available after it goes offline', async () => {
    const { links } = newLinks()
    const mac = agentFor('mac', { favorites: [{ label: 'demo', path: '/a/demo' }] })
    links.connect(mac.conn)
    mac.send({ type: 'favorites', favorites: [{ label: 'blog', path: '/a/blog' }] })
    await until(() => links.favorites('mac')[0]?.label === 'blog')
    mac.conn.close(1000, 'bye')
    await until(() => !links.isOnline('mac'))
    expect(links.favorites('mac')).toEqual([{ label: 'blog', path: '/a/blog' }])
  })
})
