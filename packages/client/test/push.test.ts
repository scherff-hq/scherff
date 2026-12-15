import { expect, test } from 'bun:test'
import { createApiClient } from '../src/api-client'
import { pushRegisterRequestSchema, presenceRequestSchema } from '../src/api/push'
import { fakeApi } from './support'

test('the api client registers and drops a push token and reports presence', async () => {
  const fake = fakeApi('/app/')
  fake.on('POST', 'push/register', () => ({ body: {} }))
  fake.on('POST', 'push/unregister', () => ({ body: {} }))
  fake.on('POST', 'presence', () => ({ body: {} }))
  const api = createApiClient({ fetch: fake.fetch, base: '/app/' })
  await api.registerPush('token-value-1234567890')
  await api.unregisterPush()
  await api.presence(true, 'client-1', 7)
  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual(['POST push/register', 'POST push/unregister', 'POST presence'])
  expect(fake.calls[0]?.body).toEqual({ token: 'token-value-1234567890' })
  expect(fake.calls[2]?.body).toEqual({ visible: true, clientId: 'client-1', idleSeconds: 7 })
})

test('the push and presence bodies are validated', () => {
  expect(pushRegisterRequestSchema.safeParse({ token: 'short' }).success).toBe(false)
  expect(pushRegisterRequestSchema.safeParse({ token: 'x'.repeat(40) }).success).toBe(true)
  expect(presenceRequestSchema.safeParse({ visible: 'yes' }).success).toBe(false)
})
