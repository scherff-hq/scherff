import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import { act } from 'react'
import { changeLocale } from '../../src/session'
import { ALT_EXIT_HOLD_MS } from '../../src/terminal/session'
import { CONV, flush, STREAM, termRig, ulid } from './support'
import type { TermOptions } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

async function opened(options: TermOptions = {}) {
  const rig = termRig(options)
  rig.open()
  await flush()
  return rig
}

test('open asks for the conversation stream, shows its title and paints the first screen', async () => {
  const rig = termRig()
  rig.open()
  expect(rig.view.queryByTestId('term-view')).not.toBeNull()
  expect(rig.view.getByTestId('term-title').textContent).toBe('Conversation 1')
  expect(rig.stateText()).toBe('Connecting')
  await flush()
  expect(rig.calls('term/open').map((call) => call.body)).toEqual([{ conversationId: ulid(CONV) }])
  expect(rig.screen().size).toEqual({ cols: 80, rows: 24 })
  expect(rig.screen().writes).toEqual(['one\r\ntwo\x1b[2;4H'])
  expect(rig.stateText()).toBe('Live')
  expect(rig.screen().focused).toBeGreaterThan(0)
})

test('data, reset and end frames of the stream drive the screen', async () => {
  const rig = await opened()
  rig.event({ type: 'term.data', streamId: STREAM, data: 'hello' })
  expect(rig.screen().writes.at(-1)).toBe('hello')
  rig.event({ type: 'term.reset', streamId: STREAM, view: { cols: 100, rows: 30, cursorX: 0, cursorY: 0, snapshot: 'fresh' } })
  expect(rig.screen().resets).toBe(1)
  expect(rig.screen().resizes).toEqual([[100, 30]])
  expect(rig.screen().writes.at(-1)).toBe('fresh\x1b[1;1H')
  rig.event({ type: 'term.data', streamId: ulid(901), data: 'other stream' })
  expect(rig.screen().writes).not.toContain('other stream')
})

test('frames that arrive before the open answer are replayed in order', async () => {
  const rig = termRig({ held: true })
  rig.open()
  await flush()
  rig.event({ type: 'term.data', streamId: STREAM, data: 'early1' })
  rig.event({ type: 'term.data', streamId: STREAM, data: 'early2' })
  rig.gate?.release()
  await flush()
  expect(rig.screen().writes.slice(1)).toEqual(['early1', 'early2'])
})

test('typing is batched and sent as input to the stream', async () => {
  const rig = await opened()
  rig.screen().type('l')
  rig.screen().type('s')
  await flush()
  expect(rig.calls('term/input').map((call) => call.body)).toEqual([{ streamId: STREAM, input: { typed: 'ls' } }])
})

test('input over the chunk size is split into several requests in order, none dropped', async () => {
  const rig = await opened()
  const text = 'a'.repeat(1000) + 'b'.repeat(1000) + 'c'.repeat(10)
  rig.screen().type(text)
  await flush()
  const sent = rig.calls('term/input').map((call) => (call.body as { input: { typed: string } }).input.typed)
  expect(sent.map((chunk) => chunk.length)).toEqual([1000, 1000, 10])
  expect(sent.join('')).toBe(text)
})

test('a ping goes out every 20 seconds while the stream lives', async () => {
  const rig = await opened()
  expect(rig.timers.delays).toContain(20_000)
  rig.ping()
  await flush()
  expect(rig.calls('term/ping').map((call) => call.body)).toEqual([{ streamId: STREAM }])
  rig.ping()
  await flush()
  expect(rig.calls('term/ping')).toHaveLength(2)
})

test('an ended stream shows the ended state, freezes input and stops pings', async () => {
  const rig = await opened()
  rig.event({ type: 'term.end', streamId: STREAM })
  expect(rig.stateText()).toBe('Ended')
  expect(rig.screen().frozen).toBe(true)
  rig.screen().type('x')
  rig.ping()
  await flush()
  expect(rig.calls('term/input')).toEqual([])
  expect(rig.calls('term/ping')).toEqual([])
  expect(rig.calls('term/close')).toEqual([])
})

test('closing the overlay closes the stream, stops pings and disposes the screen', async () => {
  const rig = await opened()
  rig.click('term-close')
  await flush()
  expect(rig.view.queryByTestId('term-view')).toBeNull()
  expect(rig.calls('term/close').map((call) => call.body)).toEqual([{ streamId: STREAM }])
  expect(rig.screen().disposed).toBe(true)
  rig.ping()
  await flush()
  expect(rig.calls('term/ping')).toEqual([])
})

test('closing before the open answer arrives still closes the stream that was opened', async () => {
  const rig = termRig({ held: true })
  rig.open()
  await flush()
  rig.close()
  rig.gate?.release()
  await flush()
  expect(rig.calls('term/close').map((call) => call.body)).toEqual([{ streamId: STREAM }])
  expect(rig.screens).toEqual([])
  expect(rig.view.queryByTestId('term-view')).toBeNull()
})

test('a refused open shows the reason from the catalog and leaves no overlay', async () => {
  const rig = termRig()
  rig.reply.open = () => ({ body: { ok: false, code: 'terminal_no_pane' } })
  rig.open()
  await flush()
  expect(rig.toasts).toHaveLength(1)
  expect(rig.toasts[0]).not.toBe('')
  expect(rig.view.queryByTestId('term-view')).toBeNull()
  expect(rig.screens).toEqual([])
})

test('a lost stream on ping or input ends the session and closes it once', async () => {
  const rig = await opened()
  rig.reply.ping = () => ({ status: 404, body: { ok: false, code: 'action_stale' } })
  rig.ping()
  await flush()
  expect(rig.stateText()).toBe('Connection lost')
  expect(rig.screen().frozen).toBe(true)
  expect(rig.calls('term/close')).toHaveLength(1)
  cleanup()
  const lost = await opened()
  lost.reply.input = () => ({ status: 404, body: { ok: false, code: 'action_stale' } })
  lost.screen().type('x')
  await flush()
  expect(lost.stateText()).toBe('Connection lost')
})

test('the key bar sends escape sequences and arrows follow the application cursor mode', async () => {
  const rig = await opened()
  const press = async (name: string): Promise<void> => {
    rig.click(`term-key-${name}`)
    await flush()
  }
  await press('esc')
  await press('ctrlc')
  await press('up')
  rig.screen().cursorKeys = true
  await press('up')
  const typed = rig.calls('term/input').map((call) => (call.body as { input: { typed: string } }).input.typed)
  expect(typed).toEqual(['\x1b', '\x03', '\x1b[A', '\x1bOA'])
})

test('chrome text follows the locale', async () => {
  const rig = await opened({ locale: 'tr' })
  expect(rig.stateText()).toBe('Canlı')
})

test('opening again while one terminal is open does nothing', async () => {
  const rig = await opened()
  rig.open()
  await flush()
  expect(rig.calls('term/open')).toHaveLength(1)
})

test('relabel translates an open terminal without closing its session', async () => {
  const rig = await opened()
  const overlay = rig.view.getByTestId('term')
  setUiLocale('tr')
  act(() => {
    changeLocale(rig.session.state, 'tr')
  })
  await flush()
  setUiLocale('en')
  expect(rig.view.getByTestId('term')).toBe(overlay)
  expect(rig.view.queryByTestId('term-view')).not.toBeNull()
  expect(rig.stateText()).toBe('Canlı')
  expect(rig.view.getByTestId('term-close').getAttribute('aria-label')).toBe(tr['term.close'])
  expect(rig.calls('term/close')).toEqual([])
  expect(en['term.close']).not.toBe(tr['term.close'])
})

test('while the stream is connecting the status shows a spinner and it is gone once the screen is live', async () => {
  const rig = termRig()
  rig.open()
  expect(rig.view.getByTestId('term-state').querySelectorAll('[data-testid="spinner"]').length).toBe(1)
  await flush()
  expect(rig.view.getByTestId('term-state').querySelectorAll('[data-testid="spinner"]').length).toBe(0)
})

test('the close icon is drawn as a visible stroke on desktop and phone', async () => {
  const rig = await opened()
  const svg = rig.view.getByTestId('term-close').querySelector('svg')
  const path = svg?.querySelector('path')
  expect([svg?.getAttribute('fill'), svg?.getAttribute('width'), svg?.getAttribute('height')]).toEqual(['none', '20', '20'])
  expect([path?.getAttribute('stroke'), path?.getAttribute('stroke-width'), path?.getAttribute('stroke-linecap')]).toEqual(['#ffffff', '2', 'round'])
})

test('an open that fails on the network toasts the open failure text and leaves no overlay', async () => {
  const rig = termRig()
  rig.reply.open = () => ({ status: 500, body: { code: 'internal' } })
  rig.open()
  await flush()
  expect(rig.toasts).toEqual([en['term.open_failed']])
  expect(rig.view.queryByTestId('term-view')).toBeNull()
})

test('escape goes to the terminal and does not close it, only the close button does', async () => {
  const rig = await opened()
  act(() => {
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(rig.view.getByTestId('term-view'), { key: 'Escape' })
  })
  await flush()
  expect(rig.view.queryByTestId('term-view')).not.toBeNull()
  expect(rig.calls('term/close')).toEqual([])
})

test('the terminal keeps its header and keys clear of the status bar and the side navigation bar', async () => {
  const rig = await opened({ insets: { top: 30, left: 12, right: 24, bottom: 0 } })
  const view = getComputedStyle(rig.view.getByTestId('term-view'))
  expect([view.paddingLeft, view.paddingRight]).toEqual(['12px', '24px'])
  expect(getComputedStyle(rig.view.getByTestId('term-head')).paddingTop).toBe('40px')
})

const LEAVE_ALTERNATE = '\x1b[?1049l'

test('a stream that ends right after leaving the alternate screen keeps the last screen painted', async () => {
  const rig = await opened()
  rig.event({ type: 'term.data', streamId: STREAM, data: `\x1b[?1049hlast screen${LEAVE_ALTERNATE}` })
  rig.event({ type: 'term.end', streamId: STREAM })
  expect(rig.screen().writes.join('')).toContain('last screen')
  expect(rig.screen().writes.join('')).not.toContain(LEAVE_ALTERNATE)
  expect(rig.stateText()).toBe('Ended')
  expect(rig.screen().frozen).toBe(true)
})

test('leaving the alternate screen is applied once more output follows it', async () => {
  const rig = await opened()
  rig.event({ type: 'term.data', streamId: STREAM, data: `body${LEAVE_ALTERNATE}` })
  expect(rig.screen().writes.at(-1)).toBe('body')
  rig.event({ type: 'term.data', streamId: STREAM, data: '$ ' })
  expect(rig.screen().writes.at(-1)).toBe(`${LEAVE_ALTERNATE}$ `)
})

test('leaving the alternate screen is applied after the hold when nothing follows', async () => {
  const rig = await opened()
  rig.event({ type: 'term.data', streamId: STREAM, data: LEAVE_ALTERNATE })
  expect(rig.screen().writes).not.toContain(LEAVE_ALTERNATE)
  expect(rig.timers.delays).toContain(ALT_EXIT_HOLD_MS)
  rig.ping()
  rig.ping()
  await flush()
  expect(rig.screen().writes.at(-1)).toBe(LEAVE_ALTERNATE)
})

test('output after the exit sequence is held with it and dropped when the stream ends', async () => {
  const rig = await opened()
  rig.event({ type: 'term.data', streamId: STREAM, data: `body${LEAVE_ALTERNATE}\x1b[23;0;0t\x1b[?25h\r\nbye` })
  expect(rig.screen().writes.at(-1)).toBe('body')
  rig.event({ type: 'term.end', streamId: STREAM })
  expect(rig.screen().writes.at(-1)).toBe('body')
  expect(rig.stateText()).toBe('Ended')
})

test('an exit sequence split across chunks is held and joined', async () => {
  const rig = await opened()
  rig.event({ type: 'term.data', streamId: STREAM, data: 'body\x1b[?10' })
  expect(rig.screen().writes.at(-1)).toBe('body')
  rig.event({ type: 'term.data', streamId: STREAM, data: '49l' })
  expect(rig.screen().writes.at(-1)).toBe('body')
  rig.event({ type: 'term.end', streamId: STREAM })
  expect(rig.screen().writes.join('')).not.toContain('\x1b[?10')
})

test('held exit output is written in order once more output follows', async () => {
  const rig = await opened()
  rig.event({ type: 'term.data', streamId: STREAM, data: `body${LEAVE_ALTERNATE}\x1b[23;0;0t` })
  rig.event({ type: 'term.data', streamId: STREAM, data: '$ ' })
  expect(rig.screen().writes.at(-1)).toBe(`${LEAVE_ALTERNATE}\x1b[23;0;0t$ `)
})
