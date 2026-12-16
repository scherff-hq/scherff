import { afterEach, expect, test } from 'bun:test'
import { bootApp, bootPayload, conversation, flush } from '../support'
import { STREAM } from '../terminal/support'
import { cleanup, fireEvent } from '@testing-library/react'

afterEach(() => {
  cleanup()
})

test('a popped terminal window shows only the terminal of its session and closes through the host', async () => {
  const closed: number[] = []
  const { view } = bootApp(
    (fake) => {
      fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)], seq: 1 }) }))
      fake.on('POST', 'term/open', () => ({ body: { streamId: STREAM, cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'x' } }))
      fake.on('POST', 'term/close', () => ({ body: { ok: true } }))
    },
    { host: { popout: { sessionId: conversation(1).id, close: () => closed.push(1) } } },
  )
  await flush()
  expect(view.queryByTestId('popout')).not.toBeNull()
  expect(view.queryByTestId('term-view')).not.toBeNull()
  expect(view.queryByTestId('shell')).toBeNull()
  expect(view.queryByTestId('term-expand')).toBeNull()
  fireEvent.click(view.getByTestId('term-close'))
  expect(closed).toEqual([1])
})
