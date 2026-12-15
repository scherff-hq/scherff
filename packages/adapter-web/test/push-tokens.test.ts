import { afterEach, expect, test } from 'bun:test'
import { createPushTokens } from '../src/server/push/tokens'
import { cleanRigs, fakeCore } from '@scherff/sdk/testing'

afterEach(cleanRigs)

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const TOKEN_1 = 'token-one-'.repeat(4)
const TOKEN_2 = 'token-two-'.repeat(4)

test('a device keeps one token and registering again replaces it', async () => {
  const tokens = createPushTokens(fakeCore().ctx.kv, () => 5)
  await tokens.register(A, TOKEN_1)
  await tokens.register(A, TOKEN_2)
  expect(await tokens.list()).toEqual([{ deviceId: A, token: TOKEN_2, updatedAt: 5 }])
})

test('a token that moves to another device is taken from the first one', async () => {
  const tokens = createPushTokens(fakeCore().ctx.kv)
  await tokens.register(A, TOKEN_1)
  await tokens.register(B, TOKEN_1)
  expect((await tokens.list()).map((entry) => entry.deviceId)).toEqual([B])
})

test('unregistering, removing a token and clearing drop entries', async () => {
  const tokens = createPushTokens(fakeCore().ctx.kv)
  await tokens.register(A, TOKEN_1)
  await tokens.register(B, TOKEN_2)
  await tokens.unregister(A)
  expect((await tokens.list()).map((entry) => entry.deviceId)).toEqual([B])
  await tokens.removeToken(TOKEN_2)
  expect(await tokens.list()).toEqual([])
  await tokens.register(A, TOKEN_1)
  await tokens.clear()
  expect(await tokens.list()).toEqual([])
})
