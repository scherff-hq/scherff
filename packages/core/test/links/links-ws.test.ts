import { expect } from 'bun:test'
import { createLinks } from '../../src/index'
import { noop, until } from '../support/helpers'
import { hello, withHub } from '../support/ws'
import { eachStore } from '../support/stores'

eachStore('a real WebSocket agent double reaches isOnline, answers a command and goes offline on close', async (env) => {
  const links = createLinks({
    log: () => () => {
      noop()
    },
  })
  await withHub(
    env,
    {
      onConnection: (conn) => {
        links.connect(conn)
      },
    },
    async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const socket = hub.socket(laptop.token)
      await until(() => socket.open)
      socket.ws.send(JSON.stringify(hello(laptop.id, { accounts: [{ id: 'default', isDefault: true }] })))
      await until(() => links.isOnline(laptop.id))
      expect(links.accounts(laptop.id, 'claude')).toHaveLength(1)
      socket.ws.addEventListener('message', (e) => {
        const msg = JSON.parse(String(e.data)) as { type: string; requestId?: string }
        if (msg.type === 'command') socket.ws.send(JSON.stringify({ type: 'result', requestId: msg.requestId, ok: true }))
      })
      await links.command(laptop.id, 'stop', { tag: 't1' })
      expect(links.sendPlugin(laptop.id, 'notes', 'ping', {})).toBe(true)
      await until(() => socket.messages.some((m) => m.includes('"plugin"')))
      socket.ws.close()
      await until(() => !links.isOnline(laptop.id))
    },
  )
})
