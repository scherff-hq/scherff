import { afterEach, beforeEach, expect, test } from 'bun:test'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFcmSender } from '../src/server/push/fcm'

let dir = ''
let file = ''
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fcm-'))
  file = join(dir, 'service-account.json')
  writeFileSync(
    file,
    JSON.stringify({
      project_id: 'demo-project',
      client_email: 'push@demo-project.iam.example.test',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      token_uri: 'https://oauth.example.test/token',
    }),
  )
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

interface Call {
  url: string
  init: RequestInit
}

function rig(answer: (call: Call, index: number) => Response, clock = { now: 1_000_000 }) {
  const calls: Call[] = []
  const logged: string[] = []
  const fetcher = ((url: string, init: RequestInit) => {
    const call = { url, init }
    calls.push(call)
    if (url === 'https://oauth.example.test/token') return Promise.resolve(Response.json({ access_token: `access-${String(calls.length)}`, expires_in: 3600 }))
    return Promise.resolve(answer(call, calls.length))
  }) as unknown as typeof fetch
  const sender = createFcmSender({ file, fetch: fetcher, now: () => clock.now, log: (entry) => logged.push(entry.message) })
  return { calls, logged, sender, clock }
}

const message = { data: { type: 'message', conversationId: 'c1' }, priority: 'high' as const }

test('it signs a service account assertion, caches the access token and posts the message to the project', async () => {
  const { calls, sender } = rig(() => Response.json({ name: 'projects/demo-project/messages/1' }))
  expect(await sender.send('device-token', message)).toBe('sent')
  expect(await sender.send('device-token-2', message)).toBe('sent')
  const tokenCalls = calls.filter((call) => call.url === 'https://oauth.example.test/token')
  expect(tokenCalls).toHaveLength(1)
  const form = new URLSearchParams((tokenCalls[0]?.init.body as URLSearchParams).toString())
  expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
  const [head, claims, signature] = String(form.get('assertion')).split('.')
  expect(JSON.parse(Buffer.from(String(head), 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' })
  expect(JSON.parse(Buffer.from(String(claims), 'base64url').toString())).toMatchObject({
    iss: 'push@demo-project.iam.example.test',
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth.example.test/token',
    iat: 1000,
    exp: 4600,
  })
  expect(
    createVerify('RSA-SHA256')
      .update(`${String(head)}.${String(claims)}`)
      .verify(publicKey, String(signature), 'base64url'),
  ).toBe(true)
  const sends = calls.filter((call) => call.url.includes('/messages:send'))
  expect(sends[0]?.url).toBe('https://fcm.googleapis.com/v1/projects/demo-project/messages:send')
  expect((sends[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer access-1')
  expect(JSON.parse(sends[0]?.init.body as string)).toEqual({
    message: { token: 'device-token', data: message.data, android: { priority: 'high', ttl: '3600s' } },
  })
})

test('a new access token is fetched once the cached one is about to expire', async () => {
  const { calls, sender, clock } = rig(() => Response.json({}))
  await sender.send('t', message)
  clock.now += 3_600_000
  await sender.send('t', message)
  expect(calls.filter((call) => call.url === 'https://oauth.example.test/token')).toHaveLength(2)
})

test('an unregistered or malformed token is reported invalid and other failures are only failed', async () => {
  const unknown = rig(() => Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }))
  expect(await unknown.sender.send('t', message)).toBe('invalid')
  const bad = rig(() =>
    Response.json(
      {
        error: {
          status: 'INVALID_ARGUMENT',
          details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token' }] }],
        },
      },
      { status: 400 },
    ),
  )
  expect(await bad.sender.send('t', message)).toBe('invalid')
  const down = rig(() => new Response('', { status: 503 }))
  expect(await down.sender.send('t', message)).toBe('failed')
})

test('a rejected access token is refreshed once and the send is retried', async () => {
  let sends = 0
  const { calls, sender } = rig(() => (++sends === 1 ? new Response('', { status: 401 }) : Response.json({})))
  expect(await sender.send('t', message)).toBe('sent')
  expect(calls.filter((call) => call.url === 'https://oauth.example.test/token')).toHaveLength(2)
})

test('a missing or broken key file fails the send without leaking the file into the log', async () => {
  rmSync(file)
  const { sender, logged } = rig(() => Response.json({}))
  expect(await sender.send('t', message)).toBe('failed')
  expect(logged).toEqual(['push service account unreadable'])
  writeFileSync(file, '{"private_key":"secret-material"}')
  const second = rig(() => Response.json({}))
  expect(await second.sender.send('t', message)).toBe('failed')
  expect(second.logged.join(' ')).not.toContain('secret-material')
})

test('a payload problem or a plain not found never marks the token as dead', async () => {
  const payload = rig(() =>
    Response.json({ error: { status: 'INVALID_ARGUMENT', details: [{ fieldViolations: [{ field: 'message.data' }] }] } }, { status: 400 }),
  )
  expect(await payload.sender.send('t', message)).toBe('failed')
  const plain = rig(() => Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 }))
  expect(await plain.sender.send('t', message)).toBe('failed')
  const missing = rig(() => Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }))
  expect(await missing.sender.send('t', message)).toBe('failed')
})

test('a broken key file is logged once until the file changes', async () => {
  rmSync(file)
  const { sender, logged } = rig(() => Response.json({}))
  await sender.send('t', message)
  await sender.send('t', message)
  await sender.send('t', message)
  expect(logged).toEqual(['push service account unreadable'])
  writeFileSync(file, '{"nope":true}')
  await sender.send('t', message)
  expect(logged).toEqual(['push service account unreadable', 'push service account unreadable'])
})
