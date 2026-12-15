import { expect, test } from 'bun:test'
import { act } from 'react'
import { API_VERSION } from '@scherff/client'
import { bootApp, bootPayload, conversation, flush } from '../support'

function active() {
  const listeners = new Set<(on: boolean) => void>()
  return {
    watch: (listener: (on: boolean) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    change: (on: boolean) => {
      for (const listener of [...listeners]) listener(on)
    },
    count: () => listeners.size,
  }
}

const good = (fake: ReturnType<typeof bootApp>['fake'], seq = 7) => {
  fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)], seq }) }))
}

test('going to the background closes the socket at once and coming back opens one from the latest seq', async () => {
  const away = active()
  const { sockets, session } = bootApp(
    (fake) => {
      good(fake)
    },
    { deps: { watchActive: away.watch } },
  )
  await flush()
  expect(sockets.opened.length).toBe(1)
  act(() => {
    away.change(false)
  })
  expect(sockets.opened[0]?.closed).toBe(true)
  expect(session().state.link).toBe('down')
  act(() => {
    away.change(true)
  })
  await flush()
  expect(sockets.opened.length).toBe(2)
  expect(sockets.opened[1]?.url).toContain('since=7')
})

test('coming back while a boot is still running opens a single socket', async () => {
  const away = active()
  let release = (): void => undefined
  const { sockets, fake } = bootApp(
    (api) => {
      api.on('GET', 'boot', () => ({ body: bootPayload() }))
    },
    {
      deps: { watchActive: away.watch },
      wrapFetch: (inner) =>
        ((input: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((resolve) => {
            release = () => {
              resolve(inner(input, init))
            }
          })) as typeof fetch,
    },
  )
  expect(fake.calls.length).toBe(0)
  act(() => {
    away.change(false)
  })
  act(() => {
    away.change(true)
  })
  await act(async () => {
    release()
    await flush()
  })
  expect(sockets.opened.length).toBeLessThanOrEqual(1)
})

test('a failed boot keeps the list shell with the reconnecting pill and retries with a growing delay when retrying is on', async () => {
  let calls = 0
  const { view, timers, sockets, session } = bootApp(
    (fake) => {
      fake.on('GET', 'boot', () => {
        calls += 1
        return calls < 3 ? { status: 500, body: { code: 'bad_request' } } : { body: bootPayload() }
      })
    },
    { deps: { retryBoot: true } },
  )
  await flush()
  expect(view.queryByTestId('load-failed')).toBeNull()
  expect(view.getByTestId('shell')).not.toBeNull()
  expect(view.getByTestId('boot-list')).not.toBeNull()
  expect(view.getByTestId('conn')).not.toBeNull()
  expect(session().state.link).toBe('down')
  expect(timers.delays).toEqual([1000])
  await act(async () => {
    timers.fire()
    await flush()
  })
  expect(view.getByTestId('conn')).not.toBeNull()
  expect(timers.delays).toEqual([1000, 2000])
  await act(async () => {
    timers.fire()
    await flush()
  })
  expect(view.queryByTestId('boot-list')).toBeNull()
  expect(view.getByTestId('list-screen')).not.toBeNull()
  expect(sockets.opened.length).toBe(1)
  act(() => {
    sockets.opened[0]?.open()
  })
  expect(view.queryByTestId('conn')).toBeNull()
})

test('a failed boot on the web still shows the load failure text and no pill', async () => {
  const { view } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ status: 500, body: { code: 'bad_request' } }))
  })
  await flush()
  expect(view.getByTestId('load-failed')).not.toBeNull()
  expect(view.queryByTestId('conn')).toBeNull()
})

test('a failed boot is not retried on the web', async () => {
  const { timers } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ status: 500, body: { code: 'bad_request' } }))
  })
  await flush()
  expect(timers.delays).toEqual([])
})

test('a newer hub asks the host for an update and the state stays untouched', async () => {
  let asked = 0
  const { session, sockets } = bootApp(
    (fake) => {
      fake.on('GET', 'boot', () => ({ body: { ...bootPayload({ conversations: [conversation(1)] }), apiVersion: API_VERSION + 1 } }))
    },
    {
      host: {
        onOutdated: () => {
          asked += 1
        },
      },
    },
  )
  await flush()
  expect(asked).toBe(1)
  expect(session().state.conversations.size).toBe(0)
  expect(sockets.opened.length).toBe(0)
})

test('unmounting the app stops listening to the lifecycle', async () => {
  const away = active()
  const { view } = bootApp(
    (fake) => {
      good(fake)
    },
    { deps: { watchActive: away.watch } },
  )
  await flush()
  expect(away.count()).toBe(1)
  view.unmount()
  expect(away.count()).toBe(0)
})

function unauthorizedHost() {
  const asked = { count: 0 }
  return {
    asked,
    host: {
      onUnauthorized: () => {
        asked.count += 1
      },
      onLoggedOut: () => undefined,
    },
  }
}

test('a 401 on boot tells the host once before the login screen', async () => {
  const { asked, host } = unauthorizedHost()
  bootApp(
    (fake) => {
      fake.on('GET', 'boot', () => ({ status: 401, body: { code: 'unauthorized' } }))
    },
    { host },
  )
  await flush()
  expect(asked.count).toBe(1)
})

test('a 4401 socket close tells the host once', async () => {
  const { asked, host } = unauthorizedHost()
  const { sockets } = bootApp(
    (fake) => {
      good(fake)
    },
    { host },
  )
  await flush()
  act(() => {
    sockets.opened[0]?.drop(4401)
  })
  await flush()
  expect(asked.count).toBe(1)
})

test('a 401 from a later call tells the host once even when several calls fail together', async () => {
  const { asked, host } = unauthorizedHost()
  const { session } = bootApp(
    (fake) => {
      good(fake)
      fake.on('GET', 'prefs', () => ({ status: 401, body: { code: 'unauthorized' } }))
    },
    { host },
  )
  await flush()
  await act(async () => {
    await Promise.all([
      session()
        .api.prefs()
        .catch(() => undefined),
      session()
        .api.prefs()
        .catch(() => undefined),
    ])
  })
  await flush()
  expect(asked.count).toBe(1)
})

test('signing out does not report an unauthorized session', async () => {
  const { asked, host } = unauthorizedHost()
  const { session } = bootApp(
    (fake) => {
      good(fake)
    },
    { host },
  )
  await flush()
  act(() => {
    session().leave()
  })
  expect(asked.count).toBe(0)
})
