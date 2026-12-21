import { expect, test } from 'bun:test'
import { act } from 'react'
import { en, LOGIN_LINK_COMMAND, tr } from '@scherff/client'
import { changeLocale } from '../../src/session'
import { bootApp, bootPayload, conversation, flush, ORIGIN, ulid } from '../support'

test('a 401 on boot shows the login page from the catalog and opens no socket', async () => {
  const { view, sockets } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ status: 401, body: { code: 'unauthorized' } }))
  })
  await flush()
  const form = view.getByTestId('login')
  expect(form.getAttribute('method')).toBe('post')
  expect(form.getAttribute('action')).toBe(`${ORIGIN}/login`)
  expect(form.querySelector('h1')?.textContent).toBe(en['login.title'])
  expect(form.querySelector('input[type=password]')?.getAttribute('placeholder')).toBe(en['login.password'])
  expect(form.querySelector('button[type=submit]')?.textContent).toBe(en['login.submit'])
  expect(form.querySelector('code')?.textContent).toBe(LOGIN_LINK_COMMAND)
  expect(form.querySelector('p')?.textContent).toBe(`${en['login.no_password_before']} ${LOGIN_LINK_COMMAND} ${en['login.no_password_after']}`)
  expect(sockets.opened.length).toBe(0)
})

test('the login page follows the browser language', async () => {
  const { view } = bootApp(
    (fake) => {
      fake.on('GET', 'boot', () => ({ status: 401, body: { code: 'unauthorized' } }))
    },
    { language: 'tr-TR' },
  )
  await flush()
  expect(view.getByTestId('login').querySelector('h1')?.textContent).toBe(tr['login.title'])
})

test('a good boot fills the state, renders the shell and connects the socket since the snapshot seq', async () => {
  const { view, sockets, session } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)], seq: 12 }) }))
  })
  await flush()
  expect(session().state.conversations.size).toBe(1)
  expect(sockets.opened[0]?.url).toBe('wss://panel.test/ws?since=12&api=3')
  expect(view.getByTestId('title').textContent).toBe(en['app.title'])
  expect(view.getByTestId('shell')).not.toBeNull()
  expect(view.getByTestId('list-screen')).not.toBeNull()
})

test('a failing boot shows the load failure from the catalog', async () => {
  const { view } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ status: 500, body: { code: 'bad_request' } }))
  })
  await flush()
  expect(view.getByTestId('load-failed').textContent).toBe(en['app.load_failed'])
  expect(view.queryByTestId('shell')).toBeNull()
})

test('an unauthorized socket close swaps the shell for the login page', async () => {
  const { view, sockets } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload() }))
  })
  await flush()
  act(() => {
    sockets.opened[0]?.drop(4401)
  })
  await flush()
  expect(view.getByTestId('login').getAttribute('action')).toBe(`${ORIGIN}/login`)
  expect(view.queryByTestId('shell')).toBeNull()
})

test('a 401 from any later call swaps the shell for the login page', async () => {
  const { view, session } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)], seq: 1 }) }))
    fake.on('GET', 'prefs', () => ({ status: 401, body: { code: 'unauthorized' } }))
  })
  await flush()
  await act(async () => {
    await session()
      .api.prefs()
      .catch(() => undefined)
  })
  await flush()
  expect(view.container.querySelector('input[type=password]')).not.toBeNull()
})

test('locale switch re-renders chrome text and the document title', async () => {
  const { view, session } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ locale: 'en' }) }))
  })
  await flush()
  expect(document.title).toBe(en['app.title'])
  act(() => {
    changeLocale(session().state, 'tr')
  })
  await flush()
  expect(document.documentElement.lang).toBe('tr')
  expect(session().state.locale).toBe('tr')
  expect(view.getByTestId('title').textContent).toBe(tr['app.title'])
})

test('a locale switch keeps the terminal overlay mounted and relabels it', async () => {
  const { view, session } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ locale: 'en' }) }))
    fake.on('POST', 'term/open', () => ({ body: { streamId: ulid(900), cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: '' } }))
  })
  await flush()
  const overlay = view.getByTestId('term')
  act(() => {
    session().terminal.open(ulid(1))
  })
  await flush()
  expect(view.getByTestId('term-close').getAttribute('aria-label')).toBe(en['term.close'])
  act(() => {
    changeLocale(session().state, 'tr')
  })
  await flush()
  expect(view.getByTestId('term')).toBe(overlay)
  expect(view.getByTestId('term-close').getAttribute('aria-label')).toBe(tr['term.close'])
})

test('the user locale from the server wins over the hub locale', async () => {
  const { session } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ locale: 'en', user: { locale: 'tr' } }) }))
  })
  await flush()
  expect(session().state.locale).toBe('tr')
})

test('the host audio form builder reaches the transcribe request', async () => {
  const built: string[] = []
  const { session, fake } = bootApp(
    (api) => {
      api.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)] }) }))
      api.on('POST', 'voice/transcribe', () => ({ body: { text: 'ok', server: 's1', fallback: false, ms: 5 } }))
    },
    {
      host: {
        audioForm: (audio) => {
          built.push(audio.name)
          return new FormData()
        },
      },
    },
  )
  await flush()
  await session().api.transcribe({ name: 'm.m4a', type: 'audio/mp4', durationMs: 1500, uri: 'file:///x' })
  expect(built).toEqual(['m.m4a'])
  expect(fake.calls.some((call) => call.path === 'voice/transcribe')).toBe(true)
})
