import { expect, test } from 'bun:test'
import { act } from 'react'
import { connectSocket, en } from '@scherff/client'
import { fakeSockets } from '../support'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { ConnectionPill } from '../../src/shell/ConnectionPill'

function rig() {
  const wrapped = sessionWrap(<ConnectionPill />)
  const sockets = fakeSockets()
  const link = connectSocket({
    state: wrapped.state,
    api: wrapped.session.api,
    base: '/',
    origin: 'wss://panel.test',
    factory: sockets.factory,
    schedule: wrapped.timers.schedule,
    onUnauthorized: () => undefined,
  })
  const view = renderUi(wrapped.element)
  return { ...wrapped, view, sockets, link }
}

test('the reconnecting indicator is hidden while the socket is up and shows a spinner and the catalog text while it is down', () => {
  const { view, sockets, link } = rig()
  expect(view.queryByTestId('conn')).toBeNull()
  act(() => {
    sockets.opened[0]?.open()
  })
  expect(view.queryByTestId('conn')).toBeNull()
  act(() => {
    sockets.opened[0]?.drop()
  })
  const pill = view.getByTestId('conn')
  expect(pill.getAttribute('role')).toBe('status')
  expect(pill.querySelector('[data-testid=spinner]')).not.toBeNull()
  expect(pill.textContent).toContain(en['app.reconnecting'])
  link.stop()
})

test('it hides again once a new socket opens', () => {
  const { view, state, sockets, link } = rig()
  act(() => {
    sockets.opened[0]?.open()
    sockets.opened[0]?.drop()
  })
  expect(state.link).toBe('down')
  expect(view.getByTestId('conn')).not.toBeNull()
  act(() => {
    sockets.opened[0]?.open()
  })
  expect(state.link).toBe('up')
  expect(view.queryByTestId('conn')).toBeNull()
  link.stop()
})

test('on the phone the reconnecting indicator waits the loader delay before it shows and clears at once when the link is up', async () => {
  const { usePillShown } = await import('../../src/shell/pillDelay.native')
  const { motion } = await import('../../src/theme/motion')
  function Probe({ down }: { down: boolean }) {
    return <span data-testid="shown">{usePillShown(down) ? 'yes' : 'no'}</span>
  }
  const view = renderUi(<Probe down />)
  expect(view.getByTestId('shown').textContent).toBe('no')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, motion.loaderDelay - 50))
  })
  expect(view.getByTestId('shown').textContent).toBe('no')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  expect(view.getByTestId('shown').textContent).toBe('yes')
  view.rerender(<Probe down={false} />)
  expect(view.getByTestId('shown').textContent).toBe('no')
})
