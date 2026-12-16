import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { act } from 'react'
import { setUiLocale, tr } from '@scherff/client'
import { fireEvent } from '@testing-library/react'
import { changeLocale } from '../../src/session'
import { CONV, flush, STREAM, termRig, ulid } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

async function viewing(locale: 'en' | 'tr' = 'en') {
  const rig = termRig({ locale })
  rig.reply.open = () => ({ body: { streamId: STREAM, cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'one\ntwo', readOnly: true } })
  rig.open(ulid(CONV))
  await flush()
  return rig
}

test('a read-only stream hides the key bar, shows the view only label and never takes focus', async () => {
  const rig = await viewing()
  expect(rig.view.queryByTestId('term-keys')).toBeNull()
  expect(rig.view.getByTestId('term-view-only').textContent).toBe('View only')
  expect(rig.screen().focused).toBe(0)
  expect(rig.screen().frozen).toBe(true)
  expect(rig.stateText()).toBe('Live')
})

test('the first paint keeps the cursor where the text ends and the screen is reflowed to the panel size', async () => {
  const rig = await viewing()
  expect(rig.screen().writes).toEqual(['one\r\ntwo'])
  expect(rig.screen().reflows).toHaveLength(1)
  expect(rig.screen().fits).toEqual([])
  act(() => {
    fireEvent(window, new window.Event('resize'))
  })
  expect(rig.screen().reflows).toHaveLength(2)
})

test('typing sends nothing, pings still keep the stream alive and data keeps streaming', async () => {
  const rig = await viewing()
  rig.screen().type('rm -rf /')
  await flush()
  expect(rig.calls('term/input')).toEqual([])
  rig.ping()
  await flush()
  expect(rig.calls('term/ping')).toHaveLength(1)
  rig.event({ type: 'term.data', streamId: STREAM, data: 'more' })
  expect(rig.screen().writes.at(-1)).toBe('more')
})

test('the label is translated and the bar comes back for the next, interactive terminal', async () => {
  const rig = await viewing('tr')
  expect(rig.view.getByTestId('term-view-only').textContent).toBe(tr['term.view_only'])
  setUiLocale('en')
  act(() => {
    changeLocale(rig.session.state, 'en')
  })
  expect(rig.view.getByTestId('term-view-only').textContent).toBe('View only')
  rig.close()
  rig.reply.open = () => ({ body: { streamId: STREAM, cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'one' } })
  rig.open()
  await flush()
  expect(rig.view.queryByTestId('term-keys')).not.toBeNull()
  expect(rig.view.queryByTestId('term-view-only')).toBeNull()
})

test('an ended read-only stream is marked ended', async () => {
  const rig = await viewing()
  rig.event({ type: 'term.end', streamId: STREAM })
  expect(rig.stateText()).toBe('Ended')
})
