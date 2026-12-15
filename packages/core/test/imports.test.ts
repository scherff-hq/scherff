import { test, expect } from 'bun:test'

test('core resolves the protocol package', async () => {
  expect((await import('@scherff/protocol')).PROTOCOL_VERSION).toBe(4)
})
