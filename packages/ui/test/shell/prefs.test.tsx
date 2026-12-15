import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { faviconUnreadUri } from '../../src/assets/favicon-unread'
import { bootApp, bootPayload, conversation, flush } from '../support'

test('reads and writes the same prefs and unread marks as the old panel', async () => {
  const id = conversation(1).id
  const { view, fake, session } = bootApp((api) => {
    api.on('GET', 'boot', () => ({
      body: bootPayload({
        conversations: [conversation(1)],
        readState: [{ conversationId: id, readUpTo: undefined, unread: 2 }],
        prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [], sidebarWidth: 400 },
      }),
    }))
    api.on('POST', 'prefs', (call) => ({ body: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...(call.body as object) } }))
  })
  await flush()
  expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual(['GET boot', 'POST presence'])
  expect(session().state.prefs.sidebarWidth).toBe(400)
  expect(view.getByTestId('side').style.width).toBe('376px')
  expect(document.querySelector('link[rel=icon]')?.getAttribute('href')).toBe(faviconUnreadUri)
  fireEvent.pointerDown(view.getByTestId('resizer'), { button: 0, clientX: 400, pointerId: 1 })
  fireEvent.pointerMove(view.getByTestId('resizer'), { clientX: 450, pointerId: 1 })
  fireEvent.pointerUp(view.getByTestId('resizer'), { clientX: 450, pointerId: 1 })
  await flush()
  const writes = fake.calls.filter((call) => call.method === 'POST' && call.path !== 'presence')
  expect(writes).toEqual([{ method: 'POST', path: 'prefs', body: { sidebarWidth: 450 } }])
  fireEvent.doubleClick(view.getByTestId('resizer'))
  await flush()
  expect(fake.calls.filter((call) => call.method === 'POST').at(-1)).toEqual({ method: 'POST', path: 'prefs', body: { sidebarWidth: null } })
})
