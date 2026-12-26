import { expect, test } from 'bun:test'
import { WsServer } from '../../src/wire/ws-server'

test('a job report reaches the job handler without a machine token', async () => {
  const seen: string[] = []
  const server = new WsServer({
    port: 0,
    authenticate: () => Promise.resolve(undefined),
    onConnection: () => undefined,
    job: (_request, id) => {
      seen.push(id)
      return Promise.resolve(new Response(null, { status: 204 }))
    },
  })
  const base = `http://127.0.0.1:${String(server.start())}/agent/job`
  try {
    expect((await fetch(`${base}/abc`, { method: 'POST' })).status).toBe(204)
    expect((await fetch(`${base}/abc/def`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(404)
    expect(seen).toEqual(['abc'])
  } finally {
    server.stop()
  }
})
