import { describe, expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { withHub } from '../support/ws'

describe('server routes', () => {
  eachStore('the websocket path still upgrades and a plain request to it is still 426', async (env) => {
    await withHub(env, {}, async (hub) => {
      const laptop = await hub.registry.add('laptop')
      const res = await fetch(`${hub.base}/agent`, { headers: { Authorization: `Bearer ${laptop.token}` } })
      expect(res.status).toBe(426)
      const nested = await fetch(`${hub.base}/agent/memory.git/info/refs`, { headers: { Authorization: `Bearer ${laptop.token}` } })
      expect(nested.status).toBe(404)
    })
  })
})
