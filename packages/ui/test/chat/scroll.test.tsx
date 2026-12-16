import { expect, mock, test } from 'bun:test'
import { useLayoutEffect, useState } from 'react'
import type { Message } from '@scherff/sdk/browser'
import { useChatScroll } from '../../src/chat/Scroll'
import { buildRows } from '../../src/chat/rows'
import type { Row } from '../../src/chat/rows'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { act, CONV, flush, message, ulid } from './support'

type Scroll = ReturnType<typeof useChatScroll>

interface Props {
  id: string
  loaded: boolean
  messages: Message[]
}

function run(count: number, id = ulid(CONV), from = 1): Message[] {
  return Array.from({ length: count }, (_, i) => message(from + i, id, { createdAt: Date.UTC(2026, 11, 1, 8, 0, from + i) }))
}

const rowsOf = (messages: Message[]): Row[] => buildRows(messages, [], 'en', Date.now()).reverse()

function Probe({ report, initial }: { report: (set: (next: Props) => void, scroll: Scroll) => void; initial: Props }) {
  const [current, set] = useState(initial)
  const rows = rowsOf(current.messages)
  const scroll = useChatScroll({
    id: current.id,
    loaded: current.loaded,
    epoch: 0,
    rows,
    messages: current.messages,
    pendingKeys: [],
    retryOlder: () => undefined,
  })
  useLayoutEffect(() => {
    report(set, scroll)
  }, [report, set, scroll])
  return null
}

function fakeList() {
  return { scrollToIndex: mock(() => undefined), scrollToOffset: mock(() => undefined) }
}

function scrollEvent(offset: number, viewport = 300, content = 3000) {
  return {
    nativeEvent: { contentOffset: { x: 0, y: offset }, layoutMeasurement: { width: 400, height: viewport }, contentSize: { width: 400, height: content } },
  } as never
}

const slot: { element: React.ReactElement | undefined } = { element: undefined }

function Holder() {
  return slot.element ?? null
}

function shared() {
  return sessionWrap(<Holder />)
}

function rig(initial: Props, wrap = shared()) {
  const out: { scroll: Scroll | undefined; set: (next: Props) => void } = { scroll: undefined, set: () => undefined }
  const report = (set: (next: Props) => void, scroll: Scroll): void => {
    out.set = set
    out.scroll = scroll
  }
  slot.element = <Probe initial={initial} report={report} />
  const view = renderUi(wrap.element)
  const scroll = (): Scroll => {
    if (out.scroll === undefined) throw new Error('not mounted')
    return out.scroll
  }
  return {
    view,
    scroll,
    set: (next: Props) => {
      out.set(next)
    },
    wrap,
  }
}

function viewAt(r: ReturnType<typeof rig>, messages: Message[], anchor: number, offset: number): void {
  const rows = rowsOf(messages)
  const at = rows.findIndex((row) => row.kind === 'message' && row.message.id === ulid(anchor))
  const { list } = r.scroll()
  act(() => {
    list.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 300 } } } as never)
    list.onContentSize(400, 3000)
    list.frames.set(rows[at]?.key ?? '', { y: 1500, height: 100 })
    list.onViewable({ viewableItems: [{ index: at, item: rows[at], key: rows[at]?.key, isViewable: true }], changed: [] } as never)
    list.onScroll(scrollEvent(offset))
  })
}

test('returning to a conversation left at the bottom shows its newest message even when messages arrived meanwhile', async () => {
  const first = run(30)
  const r = rig({ id: ulid(CONV), loaded: true, messages: first })
  act(() => {
    r.scroll().list.onScroll(scrollEvent(0))
  })
  expect(r.scroll().away).toBe(false)
  r.view.unmount()
  const again = rig({ id: ulid(CONV), loaded: false, messages: first }, r.wrap)
  const list = fakeList()
  again.scroll().list.listRef.current = list as never
  act(() => {
    again.set({ id: ulid(CONV), loaded: true, messages: [...first, ...run(1, ulid(CONV), 31)] })
  })
  await flush()
  expect(list.scrollToIndex).not.toHaveBeenCalled()
  expect(again.scroll().away).toBe(false)
})

test('returning to a conversation left scrolled up restores the same spot and not the previous conversations offset', async () => {
  const first = run(30)
  const r = rig({ id: ulid(CONV), loaded: true, messages: first })
  viewAt(r, first, 8, 750)
  expect(r.scroll().away).toBe(true)
  r.view.unmount()
  const other = rig({ id: ulid(2), loaded: true, messages: run(30, ulid(2), 1000) }, r.wrap)
  act(() => {
    other.scroll().list.onScroll(scrollEvent(0))
  })
  other.view.unmount()
  const again = rig({ id: ulid(CONV), loaded: false, messages: first }, r.wrap)
  const list = fakeList()
  again.scroll().list.listRef.current = list as never
  const grown = [...first, ...run(1, ulid(CONV), 31)]
  act(() => {
    again.set({ id: ulid(CONV), loaded: true, messages: grown })
  })
  await flush()
  const index = rowsOf(grown).findIndex((row) => row.kind === 'message' && row.message.id === ulid(8))
  expect(list.scrollToIndex).toHaveBeenCalledTimes(1)
  expect(list.scrollToIndex).toHaveBeenCalledWith({ index, viewPosition: 1, viewOffset: -(300 - (1500 + 100 - 750)), animated: false })
})

test('a late image load keeps the view at the bottom until the user scrolls', () => {
  const r = rig({ id: ulid(CONV), loaded: true, messages: run(30) })
  const list = fakeList()
  r.scroll().list.listRef.current = list as never
  act(() => {
    r.scroll().list.onScroll(scrollEvent(0))
    r.scroll().list.onContentSize(400, 3200)
  })
  expect(r.scroll().away).toBe(false)
  expect(list.scrollToIndex).not.toHaveBeenCalled()
  act(() => {
    r.scroll().list.onScroll(scrollEvent(400, 300, 3200))
    r.scroll().list.onContentSize(400, 3400)
  })
  expect(r.scroll().away).toBe(true)
  expect(list.scrollToOffset).not.toHaveBeenCalled()
})

test('at the newest message a keyboard or a growing composer keeps the newest message in view', () => {
  const r = rig({ id: ulid(CONV), loaded: true, messages: run(30) })
  const list = fakeList()
  r.scroll().list.listRef.current = list as never
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } }) as never
  act(() => {
    r.scroll().list.onLayout(layout(600))
    r.scroll().list.onScroll(scrollEvent(0, 600))
  })
  act(() => {
    r.scroll().list.onLayout(layout(300))
  })
  expect(list.scrollToOffset).not.toHaveBeenCalled()
  expect(r.scroll().away).toBe(false)
  act(() => {
    r.scroll().list.onLayout(layout(600))
  })
  expect(list.scrollToOffset).not.toHaveBeenCalled()
})

test('scrolled back in history a keyboard or a growing composer keeps the messages at the top in place', () => {
  const r = rig({ id: ulid(CONV), loaded: true, messages: run(30) })
  const list = fakeList()
  r.scroll().list.listRef.current = list as never
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } }) as never
  act(() => {
    r.scroll().list.onLayout(layout(600))
    r.scroll().list.onScroll(scrollEvent(900, 600))
  })
  act(() => {
    r.scroll().list.onLayout(layout(400))
  })
  expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 1100, animated: false })
  act(() => {
    r.scroll().list.onLayout(layout(600))
  })
  expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 900, animated: false })
})

function leftScrolledUp(): ReturnType<typeof rig> & { first: Message[] } {
  const first = run(30)
  const r = rig({ id: ulid(CONV), loaded: true, messages: first })
  viewAt(r, first, 8, 750)
  r.view.unmount()
  const again = rig({ id: ulid(CONV), loaded: false, messages: first }, r.wrap)
  return Object.assign(again, { first })
}

test('a restored conversation stays hidden until the jump to its spot has landed', async () => {
  const again = leftScrolledUp()
  const list = fakeList()
  again.scroll().list.listRef.current = list as never
  expect(again.scroll().settled).toBe(false)
  act(() => {
    again.set({ id: ulid(CONV), loaded: true, messages: again.first })
  })
  await flush()
  expect(again.scroll().settled).toBe(true)
})

test('a restored conversation stays hidden while the jump fails and shows once the retry lands', async () => {
  const again = leftScrolledUp()
  const list = fakeList()
  list.scrollToIndex = mock(() => {
    again.scroll().list.onScrollToIndexFailed({ index: 3, averageItemLength: 80 })
  })
  again.scroll().list.listRef.current = list as never
  act(() => {
    again.set({ id: ulid(CONV), loaded: true, messages: again.first })
  })
  await flush()
  expect(again.scroll().settled).toBe(false)
  list.scrollToIndex = mock(() => undefined)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150))
  })
  await flush()
  expect(again.scroll().settled).toBe(true)
})

test('a failing jump to the restored spot stops retrying once the reader touches the list', async () => {
  const again = leftScrolledUp()
  const list = fakeList()
  list.scrollToIndex = mock(() => {
    again.scroll().list.onScrollToIndexFailed({ index: 3, averageItemLength: 80 })
  })
  again.scroll().list.listRef.current = list as never
  act(() => {
    again.set({ id: ulid(CONV), loaded: true, messages: again.first })
  })
  await flush()
  expect(again.scroll().settled).toBe(false)
  const jumps = list.scrollToIndex.mock.calls.length
  act(() => {
    again.scroll().list.drag.onScrollBeginDrag()
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150))
  })
  await flush()
  expect(list.scrollToIndex.mock.calls.length).toBe(jumps)
  expect(again.scroll().settled).toBe(true)
})

test('a conversation opened at the bottom is never hidden', () => {
  const r = rig({ id: ulid(CONV), loaded: true, messages: run(5) })
  expect(r.scroll().settled).toBe(true)
})
