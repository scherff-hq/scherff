import { expect, test } from 'bun:test'
import { act, createEvent, fireEvent, within } from '@testing-library/react'
import { openBeside, openPanes, select } from '@scherff/client'
import type { PaneSplit } from '@scherff/client'
import { PANES_KEY } from '../../src/panes/memory'
import { MOVE_TYPE, PANE_TYPE, spotAt } from '../../src/panes/spot'
import { fakeHost } from '../host'
import { bootApp, bootPayload, conversation, flush } from '../support'
import type { BootOptions } from '../support'

const items = [1, 2, 3, 4, 5].map((n) => conversation(n))
const [a, b, c, d, e] = items.map((item) => item.id) as [string, string, string, string, string]
const saved = JSON.stringify({ axis: 'row', share: 0.4, first: a, second: b })

async function setup(options: BootOptions = {}) {
  const host = fakeHost().storage
  const booted = bootApp(
    (fake) => {
      fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: items }) }))
      for (const { id } of items) fake.on('GET', `messages?conversation=${id}`, () => ({ body: { messages: [] } }))
    },
    { width: 1440, ...options, host: { storage: host, platform: 'web', ...options.host } },
  )
  await flush()
  const { state } = booted.session()
  return {
    ...booted,
    state,
    storage: host,
    row: (id: string) => booted.view.getByTestId(`row-${id}`),
    pane: (id: string) => booted.view.getByTestId(`pane-${id}`),
    head: (id: string) => within(booted.view.getByTestId(`pane-${id}`)).getByTestId('chat-head'),
    input: (id: string) => within(booted.view.getByTestId(`pane-${id}`)).getByTestId<HTMLTextAreaElement>('composer-input'),
    open: async (...ids: string[]) => {
      act(() => {
        for (const id of ids) openBeside(state, id)
      })
      await flush()
    },
  }
}

function transfer(data: Record<string, string>) {
  return {
    types: Object.keys(data),
    getData: (type: string) => data[type] ?? '',
    setData: (type: string, value: string) => {
      data[type] = value
    },
    effectAllowed: 'all',
  }
}

function sized(node: HTMLElement, width: number, height: number): void {
  node.getBoundingClientRect = () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => undefined })
}

function drag(kind: 'dragOver' | 'drop', node: HTMLElement, data: Record<string, string>, x: number, y: number): void {
  const event = createEvent[kind](node, { dataTransfer: transfer(data) })
  Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y } })
  fireEvent(node, event)
}

test('a plain click keeps one chat and a click with the command key opens another beside it', async () => {
  const r = await setup()
  fireEvent.click(r.row(a))
  await flush()
  expect(r.view.queryByTestId('pane-close')).toBeNull()
  fireEvent.click(r.row(b), { metaKey: true })
  await flush()
  expect(openPanes(r.state)).toEqual([a, b])
  expect(r.view.getAllByTestId('composer-input')).toHaveLength(2)
  expect(r.pane(b).dataset.active).toBe('true')
  fireEvent.click(r.row(c))
  await flush()
  expect(openPanes(r.state)).toEqual([a, c])
})

test('the row menu opens a conversation beside the current one and hides the item once it is open', async () => {
  const r = await setup()
  await r.open(a)
  fireEvent.contextMenu(r.row(b))
  fireEvent.click(r.view.getByText('Open beside'))
  await flush()
  expect(openPanes(r.state)).toEqual([a, b])
  fireEvent.contextMenu(r.row(b))
  expect(r.view.queryByText('Open beside')).toBeNull()
})

test('opening beside keeps the first chat mounted', async () => {
  const r = await setup()
  await r.open(a)
  const before = r.input(a)
  await r.open(b, c)
  expect(r.input(a)).toBe(before)
})

test('pressing inside a pane focuses it and typing goes to its own draft', async () => {
  const r = await setup()
  await r.open(a, b)
  fireEvent.pointerDown(r.input(a))
  expect(r.state.current).toBe(a)
  fireEvent.change(r.input(a), { target: { value: 'only here' } })
  expect(r.input(a).value).toBe('only here')
  expect(r.input(b).value).toBe('')
})

test('picking an open conversation in the list puts the cursor in its message box', async () => {
  const r = await setup()
  await r.open(a, b)
  fireEvent.click(r.row(a))
  await flush()
  expect(document.activeElement).toBe(r.input(a))
})

test('closing panes ends with a single plain chat', async () => {
  const r = await setup()
  await r.open(a, b)
  const close = within(r.pane(b)).getByTestId('pane-close')
  fireEvent.pointerDown(close)
  fireEvent.click(close)
  await flush()
  expect(r.state.current).toBe(a)
  expect(r.view.queryByTestId('pane-close')).toBeNull()
  expect(r.view.getByTestId('chat-pin')).toBeTruthy()
})

test('a pane is dragged by its head to the edge of another one', async () => {
  const r = await setup()
  await r.open(a, b)
  const data: Record<string, string> = {}
  expect(r.head(a).draggable).toBe(true)
  fireEvent.dragStart(r.head(a), { dataTransfer: transfer(data) })
  expect(data).toEqual({ [PANE_TYPE]: a, [MOVE_TYPE]: a })
  sized(r.pane(b), 700, 800)
  drag('dragOver', r.pane(b), data, 350, 780)
  expect(r.view.getByTestId('pane-spot').dataset.spot).toBe('bottom')
  drag('drop', r.pane(b), data, 350, 780)
  await flush()
  expect(r.view.queryByTestId('pane-spot')).toBeNull()
  expect(r.state.panes).toEqual({ axis: 'column', share: 0.5, first: b, second: a })
})

test('a conversation dragged from the list splits the only open chat', async () => {
  const r = await setup()
  await r.open(a)
  const data: Record<string, string> = {}
  fireEvent.dragStart(r.row(b), { dataTransfer: transfer(data) })
  sized(r.pane(a), 1000, 800)
  drag('drop', r.pane(a), data, 10, 400)
  await flush()
  expect(openPanes(r.state)).toEqual([b, a])
})

test('with four panes a new conversation can only replace one', async () => {
  const r = await setup()
  await r.open(a, b, c, d)
  sized(r.pane(a), 700, 800)
  drag('dragOver', r.pane(a), { [PANE_TYPE]: e }, 5, 400)
  expect(r.view.getByTestId('pane-spot').dataset.spot).toBe('center')
  drag('drop', r.pane(a), { [PANE_TYPE]: e }, 5, 400)
  await flush()
  expect(openPanes(r.state)).toEqual([e, c, b, d])
})

test('files and other drags are not taken for a pane', async () => {
  const r = await setup()
  await r.open(a, b)
  drag('dragOver', r.pane(a), { Files: '' }, 5, 5)
  expect(r.view.queryByTestId('pane-spot')).toBeNull()
})

test('the line between panes resizes them, keeps the least size and evens out on a double click', async () => {
  const r = await setup()
  await r.open(a, b)
  sized(r.view.getByTestId('pane-grid'), 1000, 800)
  const bar = r.view.getByTestId('pane-divider-root')
  fireEvent.pointerDown(bar, { button: 0, clientX: 500, pointerId: 1 })
  fireEvent.pointerMove(bar, { clientX: 640, pointerId: 1 })
  expect(r.pane(a).style.width).toBe('calc(64% - 8px)')
  expect((r.state.panes as PaneSplit).share).toBe(0.5)
  fireEvent.pointerUp(bar, { clientX: 640, pointerId: 1 })
  expect((r.state.panes as PaneSplit).share).toBeCloseTo(0.64)
  fireEvent.pointerDown(bar, { button: 0, clientX: 640, pointerId: 1 })
  fireEvent.pointerMove(bar, { clientX: 990, pointerId: 1 })
  fireEvent.pointerUp(bar, { clientX: 990, pointerId: 1 })
  expect((r.state.panes as PaneSplit).share).toBeCloseTo(0.7)
  fireEvent.doubleClick(bar)
  expect((r.state.panes as PaneSplit).share).toBe(0.5)
})

test('the split is remembered and forgotten once one chat is left', async () => {
  const r = await setup()
  await r.open(a, b)
  expect(JSON.parse((await r.storage.get(PANES_KEY)) ?? '')).toEqual({ axis: 'row', share: 0.5, first: a, second: b })
  fireEvent.click(within(r.pane(b)).getByTestId('pane-close'))
  await flush()
  expect(await r.storage.get(PANES_KEY)).toBeNull()
})

test('a remembered split opens again with its sizes', async () => {
  const storage = fakeHost().storage
  await storage.set(PANES_KEY, saved)
  const r = await setup({ host: { storage } })
  expect(openPanes(r.state)).toEqual([a, b])
  expect(r.state.current).toBe(a)
  expect(r.pane(a).style.width).toBe('calc(40% - 8px)')
})

test('a narrow window shows the list first and then only the picked chat, and the split returns when it is wide', async () => {
  const r = await setup()
  await r.open(a, b)
  act(() => {
    r.view.resize(600, 1)
  })
  expect(r.view.getAllByTestId('composer-input')).toHaveLength(1)
  expect(r.view.queryByTestId('pane-close')).toBeNull()
  act(() => {
    select(r.state, undefined)
  })
  act(() => {
    r.view.resize(1440, 1)
  })
  await flush()
  expect(r.view.getAllByTestId('composer-input')).toHaveLength(2)
})

test('the drop spot is the nearest edge with room, otherwise the middle', () => {
  const box = { left: 100, top: 50, width: 800, height: 600 }
  expect(spotAt(box, 120, 350, false)).toBe('left')
  expect(spotAt(box, 880, 350, false)).toBe('right')
  expect(spotAt(box, 500, 60, false)).toBe('top')
  expect(spotAt(box, 500, 640, false)).toBe('bottom')
  expect(spotAt(box, 500, 350, false)).toBe('center')
  expect(spotAt(box, 120, 350, true)).toBe('center')
  expect(spotAt({ ...box, width: 500 }, 120, 350, false)).toBe('center')
})
