import { afterAll, describe, expect, test } from 'bun:test'
import { MEMORY_DEFAULTS, type MemorySettings } from '@scherff/protocol'
import { ofType, setup, tick } from './support/core'
import { cfg, inbound, rollover, stop, withoutRollover } from './support/rollover'
import { cleanupDirs } from './support/sessions'

afterAll(cleanupDirs)

describe('memory settings in the core', () => {
  test('hello says the agent takes memory settings', () => {
    expect(setup({ onMemorySettings: () => undefined }).core.hello().memory).toBe(true)
    expect(setup().core.hello().memory).toBeUndefined()
  })

  test('a memorySettings message reaches onMemorySettings', async () => {
    const calls: (MemorySettings | null)[] = []
    const s = setup({ onMemorySettings: (settings) => calls.push(settings) })
    s.hub.send({ type: 'memorySettings', settings: MEMORY_DEFAULTS })
    s.hub.send({ type: 'memorySettings', settings: null })
    await tick()
    expect(calls).toEqual([MEMORY_DEFAULTS, null])
  })

  test('turning rollover on announces the claude rollover capability and a stop over the threshold then asks for a note', async () => {
    const s = withoutRollover()
    s.core.setRollover(cfg)
    await tick()
    const accounts = ofType(s.received, 'accounts')
    expect(accounts).toHaveLength(1)
    expect(accounts[0]?.providers?.find((p) => p.id === 'claude')?.capabilities.rollover).toBe(true)
    await s.core.onHook(stop())
    expect(inbound(s)).toHaveLength(1)
  })

  test('turning rollover off stops instructions and announces it', async () => {
    const s = rollover()
    s.core.setRollover(undefined)
    await tick()
    expect(ofType(s.received, 'accounts')[0]?.providers?.find((p) => p.id === 'claude')?.capabilities.rollover).toBe(false)
    await s.core.onHook(stop())
    expect(inbound(s)).toHaveLength(0)
  })

  test('changing thresholds while on does not re-announce but applies', async () => {
    const s = rollover()
    s.core.setRollover({ ...cfg, thresholdTokens: 5000 })
    await tick()
    expect(ofType(s.received, 'accounts')).toHaveLength(0)
    await s.core.onHook(stop())
    expect(inbound(s)).toHaveLength(0)
  })
})
