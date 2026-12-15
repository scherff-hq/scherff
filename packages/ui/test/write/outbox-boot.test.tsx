import { expect, test } from 'bun:test'
import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import { OUTBOX_KEY } from '@scherff/client'
import { installDom } from '../dom'
import { bootApp, bootPayload, conversation, flush, message, ulid } from '../support'

function boot(options: Parameters<typeof bootApp>[1] = {}) {
  return bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)], seq: 1 }) }))
    fake.on('GET', `messages?conversation=${ulid(1)}`, () => ({ body: { messages: [message(1, ulid(1))] } }))
    fake.on('POST', 'intent', () => ({ body: { ok: true, messageId: ulid(9) } }))
  }, options)
}

async function opened(app: ReturnType<typeof boot>): Promise<void> {
  await flush()
  act(() => {
    fireEvent.click(app.view.getByTestId(`row-${ulid(1)}`))
  })
  await flush()
}

function say(app: ReturnType<typeof boot>, text: string): void {
  act(() => {
    fireEvent.change(app.view.getByTestId('composer-input'), { target: { value: text } })
  })
  act(() => {
    fireEvent.click(app.view.getByTestId('composer-send'))
  })
}

const sent = (app: ReturnType<typeof boot>) =>
  app.fake.calls.filter((call) => call.method === 'POST' && call.path === 'intent' && (call.body as { type: string }).type === 'userMessage')

test('keeps one copy of a message sent while offline and resends it once after reconnect', async () => {
  const net = { offline: true, keys: [] as string[] }
  const app = boot({
    wrapFetch: (inner) =>
      ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (init?.method === 'POST' && url.endsWith('/intent') && typeof init.body === 'string') {
          const body = JSON.parse(init.body) as { type: string; clientKey?: string }
          if (body.type === 'userMessage') net.keys.push(body.clientKey ?? '')
          if (net.offline && body.type === 'userMessage') return Promise.reject(new TypeError('offline'))
        }
        return inner(input, init)
      }) as typeof fetch,
  })
  await opened(app)
  say(app, 'written in the tunnel')
  await flush()
  const pending = () => app.view.queryAllByTestId('message').filter((node) => node.getAttribute('data-id')?.startsWith('pending-'))
  expect(pending().length).toBe(1)
  expect(app.session().state.drafts.get(ulid(1))).toBeUndefined()
  net.offline = false
  for (let round = 0; round < 12 && app.session().outbox.of(ulid(1))[0]?.status !== 'sent'; round += 1) {
    act(() => {
      app.timers.fire()
    })
    await flush()
  }
  const calls = app.fake.calls.filter((call) => call.method === 'POST' && call.path === 'intent' && (call.body as { type: string }).type === 'userMessage')
  expect(calls.length).toBe(1)
  expect(net.keys.length).toBeGreaterThanOrEqual(2)
  expect(new Set(net.keys).size).toBe(1)
  expect(app.session().outbox.of(ulid(1))[0]?.status).toBe('sent')
  app.session().outbox.reconcile()
  expect(pending().length).toBe(1)
  const echo = message(9, ulid(1), { author: { kind: 'user' }, blocks: [{ type: 'markdown', text: 'written in the tunnel' }] })
  app.sockets.opened[0]?.handlers.message(JSON.stringify({ type: 'message.created', seq: 2, at: 1, message: echo }))
  await flush()
  expect(app.view.queryAllByTestId('message').filter((node) => node.textContent.includes('written in the tunnel')).length).toBe(1)
  expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull()
})

test('a message left unsent is kept in storage and comes back as a failed bubble after a reload', async () => {
  installDom()
  window.localStorage.setItem(
    OUTBOX_KEY,
    JSON.stringify([
      { key: 1, clientKey: 'old', conversationId: ulid(1), text: 'left behind', status: 'sending', after: '', createdAt: Date.now() - 3_600_000 },
    ]),
  )
  const app = boot()
  await opened(app)
  const bubble = app.view.queryAllByTestId('message').find((node) => node.textContent.includes('left behind'))
  expect(bubble?.getAttribute('data-state')).toBe('failed')
  expect(sent(app).length).toBe(0)
  window.localStorage.clear()
})

test('a phone keeps drafts and unsent messages in the host storage and loads them before the panel starts', async () => {
  const data = new Map<string, string>([
    [`scherff.draft.${ulid(1)}`, 'phone draft'],
    [OUTBOX_KEY, JSON.stringify([{ key: 1, clientKey: 'p', conversationId: ulid(1), text: 'phone unsent', after: '', createdAt: Date.now() - 3_600_000 }])],
  ])
  const app = boot({
    host: {
      platform: 'android',
      storage: {
        get: (key) => Promise.resolve(data.get(key) ?? null),
        set: (key, value) => Promise.resolve(void data.set(key, value)),
        remove: (key) => Promise.resolve(void data.delete(key)),
        keys: () => Promise.resolve([...data.keys()]),
      },
    },
  })
  await opened(app)
  expect(app.view.getByTestId('composer-input').getAttribute('value') ?? (app.view.getByTestId('composer-input') as HTMLTextAreaElement).value).toBe(
    'phone draft',
  )
  expect(app.view.queryAllByTestId('message').some((node) => node.textContent.includes('phone unsent'))).toBe(true)
  act(() => {
    fireEvent.change(app.view.getByTestId('composer-input'), { target: { value: 'phone typed' } })
  })
  await flush()
  expect(data.get(`scherff.draft.${ulid(1)}`)).toBe('phone typed')
})
