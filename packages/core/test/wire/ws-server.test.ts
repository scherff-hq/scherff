import { describe, expect, test } from 'bun:test'
import { CLOSE_CODES, MAX_FRAME_BYTES, PROTOCOL_VERSION } from '@scherff/protocol'
import { WsServer, bearerToken, sentOk } from '../../src/index'
import { noop, until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { hello, withHub } from '../support/ws'

const upgradeHeaders = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' }
const usage = JSON.stringify({ type: 'usage', entries: [] })

describe('bearerToken', () => {
  test('parses only a bearer authorization header', () => {
    const request = (header?: string) => new Request('http://x/agent', { headers: header === undefined ? {} : { authorization: header } })
    expect(bearerToken(request('Bearer abc'))).toBe('abc')
    expect(bearerToken(request('bearer abc'))).toBe('abc')
    expect(bearerToken(request('Basic abc'))).toBeUndefined()
    expect(bearerToken(request('Bearer'))).toBeUndefined()
    expect(bearerToken(request('Bearer a b'))).toBeUndefined()
    expect(bearerToken(request())).toBeUndefined()
  })
})

describe('sentOk', () => {
  test('queued (-1) and sent (bytes) count as sent, dropped (0) does not', () => {
    expect(sentOk(-1)).toBe(true)
    expect(sentOk(42)).toBe(true)
    expect(sentOk(0)).toBe(false)
  })
})

describe('server auth', () => {
  eachStore('absent and bad tokens get 401 before upgrade, wrong path 404', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      expect((await fetch(`${hub.base}/agent`, { headers: upgradeHeaders })).status).toBe(401)
      expect((await fetch(`${hub.base}/agent`, { headers: { ...upgradeHeaders, Authorization: 'Bearer wrong' } })).status).toBe(401)
      expect((await fetch(`${hub.base}/agent`, { headers: { ...upgradeHeaders, Authorization: laptop.token } })).status).toBe(401)
      expect((await fetch(`${hub.base}/other`, { headers: { ...upgradeHeaders, Authorization: `Bearer ${laptop.token}` } })).status).toBe(404)
      expect(hub.conns).toHaveLength(0)
    })
  })

  eachStore('a socket with a bad token never opens and can send nothing', async (env) => {
    await withHub(env, {}, async (hub) => {
      const s = hub.socket('wrong')
      await until(() => s.close !== undefined)
      expect(s.open).toBe(false)
      expect(hub.conns).toHaveLength(0)
      expect(hub.received).toHaveLength(0)
    })
  })

  eachStore('a revoked token is refused on the next connection', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      await hub.registry.revoke('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.close !== undefined)
      expect(s.open).toBe(false)
    })
  })

  eachStore('the token never reaches the error callback or the log', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send('not json')
      await until(() => s.close !== undefined)
      expect(JSON.stringify([hub.errors.map(String), hub.logged])).not.toContain(laptop.token)
    })
  })
})

describe('hello', () => {
  eachStore('an authenticated socket must send hello first, else closed and nothing delivered', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify({ type: 'mirror', tag: 't', events: [] }))
      await until(() => s.close !== undefined)
      expect(s.close?.code).toBe(CLOSE_CODES.badHello)
      expect(hub.conns).toHaveLength(0)
      expect(hub.received).toHaveLength(0)
    })
  })

  eachStore('a first frame that is not json is a bad hello', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send('{{{')
      await until(() => s.close !== undefined)
      expect(s.close?.code).toBe(CLOSE_CODES.badHello)
    })
  })

  eachStore('a hello with the right protocol but a broken body is a bad hello', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION }))
      await until(() => s.close !== undefined)
      expect(s.close?.code).toBe(CLOSE_CODES.badHello)
      expect(hub.conns).toHaveLength(0)
    })
  })

  eachStore('a hello for another machine is refused', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      await hub.registry.add('box')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('box')))
      await until(() => s.close !== undefined)
      expect(s.close?.code).toBe(CLOSE_CODES.machineMismatch)
      expect(hub.conns).toHaveLength(0)
    })
  })

  eachStore('a silent authenticated socket is closed after the hello timeout', async (env) => {
    await withHub(env, { helloTimeoutMs: 50 }, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.close !== undefined)
      expect(s.close?.code).toBe(CLOSE_CODES.helloTimeout)
      expect(hub.conns).toHaveLength(0)
    })
  })

  eachStore('an accepted hello cancels the hello timeout', async (env) => {
    await withHub(env, { helloTimeoutMs: 60 }, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 1)
      await Bun.sleep(200)
      expect(s.close).toBeUndefined()
      expect(hub.conns[0]?.open).toBe(true)
    })
  })

  eachStore('no frame is accepted after a bad hello', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(usage)
      s.ws.send(JSON.stringify(hello('laptop')))
      s.ws.send(usage)
      await until(() => s.close !== undefined)
      await Bun.sleep(50)
      expect(s.close?.code).toBe(CLOSE_CODES.badHello)
      expect(hub.conns).toHaveLength(0)
      expect(hub.received).toHaveLength(0)
    })
  })

  eachStore('an older agent protocol closes with 4426 older', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop', { protocol: 1 })))
      await until(() => s.close !== undefined)
      expect(s.close).toEqual({ code: CLOSE_CODES.protocolMismatch, reason: 'older' })
      expect(hub.conns).toHaveLength(0)
    })
  })

  eachStore('an agent speaking protocol 4 is accepted', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop', { protocol: 4 })))
      await until(() => hub.conns.length === 1)
      expect(s.close).toBeUndefined()
    })
  })

  eachStore('a newer agent protocol closes with 4426 newer', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop', { protocol: PROTOCOL_VERSION + 1 })))
      await until(() => s.close !== undefined)
      expect(s.close).toEqual({ code: CLOSE_CODES.protocolMismatch, reason: 'newer' })
      expect(hub.conns).toHaveLength(0)
    })
  })

  eachStore('the protocol is decided before the rest of the hello is parsed', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const older = hub.socket(laptop.token)
      await until(() => older.open)
      older.ws.send(JSON.stringify({ type: 'hello', protocol: 1, shape: 'from the past' }))
      await until(() => older.close !== undefined)
      expect(older.close).toEqual({ code: CLOSE_CODES.protocolMismatch, reason: 'older' })
      const newer = hub.socket(laptop.token)
      await until(() => newer.open)
      newer.ws.send(JSON.stringify({ type: 'hello', protocol: 9, machineId: 7 }))
      await until(() => newer.close !== undefined)
      expect(newer.close).toEqual({ code: CLOSE_CODES.protocolMismatch, reason: 'newer' })
    })
  })
})

describe('connections', () => {
  eachStore('hello reaches onConnection, frames flow both ways, invalid ones are dropped and reported', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop', { name: 'Laptop' })))
      await until(() => hub.conns.length === 1)
      const conn = hub.conns[0]
      expect(conn?.machine).toEqual({ id: 'laptop', name: 'laptop' })
      expect(conn?.hello.name).toBe('Laptop')
      expect(hub.server.connection('laptop')).toBe(conn)
      s.ws.send(JSON.stringify({ type: 'transcriptAppend', sessionId: 's', offset: 0, lines: ['a'] }))
      s.ws.send(JSON.stringify({ type: 'bogus' }))
      s.ws.send(usage)
      conn?.send({ type: 'hookReply', hookId: 'h1', response: { ok: true } })
      await until(() => hub.received.length === 2 && s.messages.length === 1)
      expect(hub.received.map((r) => r.msg.type)).toEqual(['transcriptAppend', 'usage'])
      expect(JSON.parse(s.messages[0] ?? '{}')).toEqual({ type: 'hookReply', hookId: 'h1', response: { ok: true } })
      expect(hub.errors).toHaveLength(1)
    })
  })

  eachStore('two machines are kept apart', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const box = await hub.registry.add('box')
      const a = hub.socket(laptop.token)
      const b = hub.socket(box.token)
      await until(() => a.open && b.open)
      a.ws.send(JSON.stringify(hello('laptop')))
      b.ws.send(JSON.stringify(hello('box')))
      await until(() => hub.conns.length === 2)
      b.ws.send(usage)
      await until(() => hub.received.length === 1)
      expect(hub.received[0]?.machine).toBe('box')
      expect(hub.server.connection('laptop')?.machine.id).toBe('laptop')
      expect(hub.server.connection('box')?.machine.id).toBe('box')
    })
  })

  eachStore('a second connection for the same machine replaces the first', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const a = hub.socket(laptop.token)
      await until(() => a.open)
      a.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 1)
      const b = hub.socket(laptop.token)
      await until(() => b.open)
      b.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 2 && a.close !== undefined)
      expect(a.close?.code).toBe(CLOSE_CODES.replaced)
      expect(hub.conns[0]?.open).toBe(false)
      expect(hub.server.connection('laptop')).toBe(hub.conns[1])
      a.ws.send(usage)
      b.ws.send(usage)
      await until(() => hub.received.length === 1)
      await Bun.sleep(30)
      expect(hub.received).toHaveLength(1)
    })
  })

  eachStore('the hub answers ping with pong and does not pass it on', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop')))
      s.ws.send(JSON.stringify({ type: 'ping', id: 7 }))
      await until(() => s.messages.length === 1)
      expect(JSON.parse(s.messages[0] ?? '{}')).toEqual({ type: 'pong', id: 7 })
      expect(hub.received).toHaveLength(0)
    })
  })

  eachStore('pings keep a connection alive and a silent one is closed after the idle timeout', async (env) => {
    await withHub(env, { idleTimeoutMs: 150 }, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const box = await hub.registry.add('box')
      const alive = hub.socket(laptop.token)
      const silent = hub.socket(box.token)
      await until(() => alive.open && silent.open)
      alive.ws.send(JSON.stringify(hello('laptop')))
      silent.ws.send(JSON.stringify(hello('box')))
      for (let i = 0; i < 8; i++) {
        alive.ws.send(JSON.stringify({ type: 'ping', id: i }))
        await Bun.sleep(40)
      }
      await until(() => silent.close !== undefined)
      expect(silent.close?.code).toBe(CLOSE_CODES.idle)
      expect(alive.close).toBeUndefined()
      expect(hub.server.connection('laptop')?.open).toBe(true)
    })
  })

  eachStore('revoking a connected machine closes it on the next ping', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 1)
      s.ws.send(JSON.stringify({ type: 'ping', id: 1 }))
      await until(() => s.messages.length === 1)
      await hub.registry.revoke('laptop')
      s.ws.send(JSON.stringify({ type: 'ping', id: 2 }))
      await until(() => s.close !== undefined)
      expect(s.close?.code).toBe(CLOSE_CODES.revoked)
      expect(hub.conns[0]?.open).toBe(false)
      expect(hub.server.connection('laptop')).toBeUndefined()
      expect(s.messages).toHaveLength(1)
    })
  })

  eachStore('an oversize frame closes the socket and is not delivered', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 1)
      s.ws.send(JSON.stringify({ type: 'transcriptAppend', sessionId: 's', offset: 0, lines: ['x'.repeat(MAX_FRAME_BYTES + 1)] }))
      await until(() => s.close !== undefined)
      await until(() => hub.conns[0]?.open === false)
      expect(hub.received).toHaveLength(0)
    })
  })

  eachStore('send reports false once the connection is closed and the hub can close it itself', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 1)
      const conn = hub.conns[0]
      const closes: number[] = []
      conn?.onClose((r) => closes.push(r.code))
      expect(conn?.send({ type: 'pong', id: 1 })).toBe(true)
      conn?.close(4000, 'test')
      await until(() => s.close !== undefined)
      expect(s.close?.code).toBe(4000)
      expect(closes).toEqual([4000])
      expect(conn?.send({ type: 'pong', id: 2 })).toBe(false)
    })
  })

  eachStore('stopping the server closes every connection', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 1)
      hub.server.stop()
      await until(() => s.close !== undefined)
      expect(hub.conns[0]?.open).toBe(false)
    })
  })
})

describe('connection log', () => {
  eachStore('logs the machine id once on connect and once on disconnect, never the token', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const s = hub.socket(laptop.token)
      await until(() => s.open)
      s.ws.send(JSON.stringify(hello('laptop')))
      await until(() => hub.conns.length === 1)
      expect(hub.logged.filter((line) => line.includes('laptop'))).toEqual(['machine laptop connected'])
      hub.conns[0]?.close(4000, 'test')
      await until(() => hub.logged.includes('machine laptop disconnected (code 4000, reason "test")'))
      expect(hub.logged.filter((line) => line.includes('laptop'))).toEqual([
        'machine laptop connected',
        'machine laptop disconnected (code 4000, reason "test")',
      ])
      expect(hub.logged.join('\n')).not.toContain(laptop.token)
    })
  })
})

describe('binding', () => {
  test('the default config binds 127.0.0.1 only and logs the bound address', () => {
    const logged: string[] = []
    const server = new WsServer({ port: 0, authenticate: () => Promise.resolve(undefined), onConnection: noop, log: (line) => logged.push(line) })
    const port = server.start()
    try {
      expect(server.address).toEqual({ hostname: '127.0.0.1', port })
      expect(logged).toEqual([`listening on 127.0.0.1:${String(port)}`])
    } finally {
      server.stop()
    }
  })

  test('an explicit hostname is bound and logged', () => {
    const logged: string[] = []
    const server = new WsServer({
      port: 0,
      hostname: 'localhost',
      authenticate: () => Promise.resolve(undefined),
      onConnection: noop,
      log: (line) => logged.push(line),
    })
    const port = server.start()
    try {
      expect(logged[0]).toBe(`listening on localhost:${String(port)}`)
    } finally {
      server.stop()
    }
  })
})
