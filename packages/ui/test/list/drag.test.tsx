import { expect, test } from 'bun:test'
import { createFolderActions } from '@scherff/client'
import type { ArrangeDeps } from '@scherff/client'
import { createGesture, targetAt } from '../../src/list/dragSession'
import type { SessionDeps, Slot } from '../../src/list/dragSession'
import { arranger, dropOf, hoverOf } from '../../src/list/drop'
import type { Dragged, DropAction, Mark } from '../../src/list/drop'
import { DWELL_OPEN_MS, EDGE_ZONE, IDLE, LONG_PRESS_MS, MOVE_TOLERANCE, edgeScroll, reducePress } from '../../src/list/press'
import type { PressEffect, PressInput, PressState } from '../../src/list/press'
import { conversation, fireAt, fireEvent, folder, folderOf, must, placed, rig, ulid } from './support'
import type { ListRig } from './support'

const HEIGHT = 50

function slotsOf(ids: string[]): Slot[] {
  return ids.map((id, at) => ({ kind: 'folder', id, top: at * HEIGHT, height: HEIGHT }))
}

interface Scheduler {
  schedule: (run: () => void, ms: number) => () => void
  fire: (ms: number) => void
  pending: () => number[]
}

function scheduler(): Scheduler {
  const entries: { run: () => void; ms: number; live: boolean }[] = []
  return {
    schedule: (run, ms) => {
      const entry = { run, ms, live: true }
      entries.push(entry)
      return () => {
        entry.live = false
      }
    },
    fire: (ms) => {
      const due = entries.filter((entry) => entry.live && entry.ms === ms)
      for (const entry of due) {
        entry.live = false
        entry.run()
      }
    },
    pending: () => entries.filter((entry) => entry.live).map((entry) => entry.ms),
  }
}

interface Harness {
  gesture: ReturnType<typeof createGesture>
  calls: string[]
  actions: DropAction[]
  menus: { x: number; y: number }[]
  marks: (Mark | undefined)[]
  scrolls: number[]
  opened: string[]
  timers: Scheduler
  performed: Promise<void>[]
}

function harness(r: ListRig, item: Dragged, ids: string[], closed: string[] = []): Harness {
  const timers = scheduler()
  const calls: string[] = []
  const actions: DropAction[] = []
  const menus: { x: number; y: number }[] = []
  const marks: (Mark | undefined)[] = []
  const scrolls: number[] = []
  const opened: string[] = []
  const performed: Promise<void>[] = []
  const slots = slotsOf(ids)
  const deps: SessionDeps = {
    state: r.state,
    schedule: timers.schedule,
    slots: () => slots,
    viewport: () => ({ top: 0, height: 600, scroll: 0 }),
    scrollBy: (dy) => {
      scrolls.push(dy)
    },
    isClosed: (folderId) => closed.includes(folderId),
    open: (folderId) => {
      opened.push(folderId)
    },
    haptic: () => {
      calls.push('haptic')
    },
    lock: (locked) => {
      calls.push(locked ? 'lock' : 'unlock')
    },
    mark: (_slot, mark) => {
      marks.push(mark)
    },
    held: (next) => {
      calls.push(next === undefined ? 'release' : 'held')
    },
    menu: (_item, at) => {
      menus.push(at)
    },
    drop: (action) => {
      actions.push(action)
    },
  }
  return { gesture: createGesture(deps, item), calls, actions, menus, marks, scrolls, opened, timers, performed }
}

const arrangeDeps = (r: ListRig): ArrangeDeps => ({
  state: r.state,
  api: r.api,
  actions: createFolderActions(r.state, r.api, { prompt: () => null, confirm: () => true }, () => undefined),
})
const arrangeCalls = (r: ListRig): unknown[] => r.fake.calls.filter((c) => c.path === 'folders/arrange').map((c) => c.body)
const threeFolders = { folders: [folder('a', 'A', { order: 0 }), folder('b', 'B', { order: 1 }), folder('c', 'C', { order: 2 })] }

function aim(el: Element | null): void {
  Object.assign(must(el), { getBoundingClientRect: () => ({ top: 0, height: 100, left: 0, width: 100, right: 100, bottom: 100, x: 0, y: 0 }) })
}

test('orders folders by hand with drag on web and by long press then drag on the phone', async () => {
  const web = rig(threeFolders)
  fireEvent.dragStart(must(folderOf(web, 'c')))
  aim(folderOf(web, 'a'))
  fireAt(folderOf(web, 'a'), 'dragover', 5)
  fireAt(folderOf(web, 'a'), 'drop', 5)
  await web.settle()
  const webCalls = arrangeCalls(web)
  expect(webCalls).toEqual([
    {
      placements: [],
      folders: [
        { id: 'c', order: 0, parentId: null },
        { id: 'a', order: 1 },
        { id: 'b', order: 2 },
      ],
    },
  ])

  const phone = rig(threeFolders)
  const held = harness(phone, { type: 'folder', id: 'c' }, ['a', 'b', 'c'])
  expect(held.gesture.input({ type: 'down', at: { x: 100, y: 120 } })).toBeUndefined()
  expect(held.gesture.input({ type: 'hold' })).toBe('arm')
  expect(held.gesture.input({ type: 'move', at: { x: 100, y: 118 } })).toBeUndefined()
  expect(held.gesture.input({ type: 'move', at: { x: 100, y: 60 } })).toBe('pickup')
  expect(held.gesture.input({ type: 'move', at: { x: 100, y: 5 } })).toBe('drag')
  expect(held.marks.at(-1)).toBe('before')
  expect(held.gesture.input({ type: 'up' })).toBe('drop')
  expect(held.calls).toEqual(['haptic', 'lock', 'held', 'release', 'unlock'])
  expect(held.actions).toHaveLength(1)
  for (const action of held.actions) await (await import('../../src/list/drop')).perform(arrangeDeps(phone), action)
  await phone.settle()
  expect(arrangeCalls(phone)).toEqual(webCalls)
  expect(phone.fake.calls.filter((c) => c.method === 'GET' && c.path === 'folders')).toHaveLength(1)
})

test('a long press that lifts without moving opens the sheet menu and never counts as a tap', () => {
  const r = rig(threeFolders)
  const held = harness(r, { type: 'folder', id: 'a' }, ['a', 'b', 'c'])
  held.gesture.input({ type: 'down', at: { x: 10, y: 20 } })
  held.gesture.input({ type: 'hold' })
  held.gesture.input({ type: 'move', at: { x: 10 + MOVE_TOLERANCE, y: 20 } })
  expect(held.gesture.input({ type: 'up' })).toBe('menu')
  expect(held.menus).toEqual([{ x: 10 + MOVE_TOLERANCE, y: 20 }])
  expect(held.actions).toEqual([])
  expect(held.calls).toEqual(['haptic', 'lock', 'unlock'])
  expect(held.gesture.input({ type: 'up' })).toBeUndefined()
})

test('a finger that moves before the long press fires leaves the gesture to the list scroll', () => {
  const r = rig(threeFolders)
  const held = harness(r, { type: 'folder', id: 'a' }, ['a', 'b', 'c'])
  held.gesture.input({ type: 'down', at: { x: 10, y: 20 } })
  expect(held.gesture.input({ type: 'move', at: { x: 10, y: 20 + MOVE_TOLERANCE + 1 } })).toBe('abort')
  expect(held.gesture.input({ type: 'hold' })).toBeUndefined()
  expect(held.gesture.input({ type: 'up' })).toBeUndefined()
  expect(held.calls).toEqual(['unlock'])
})

test('the press machine follows down, hold, move and lift with the 500 ms and 8 px rules', () => {
  expect(LONG_PRESS_MS).toBe(500)
  expect(MOVE_TOLERANCE).toBe(8)
  const run = (inputs: PressInput[]): PressEffect[] => {
    let state: PressState = IDLE
    const effects: PressEffect[] = []
    for (const input of inputs) {
      const step = reducePress(state, input)
      state = step.state
      if (step.effect !== undefined) effects.push(step.effect)
    }
    return effects
  }
  const at = { x: 0, y: 0 }
  expect(run([{ type: 'down', at }, { type: 'up' }])).toEqual(['tap'])
  expect(run([{ type: 'down', at }, { type: 'hold' }, { type: 'up' }])).toEqual(['arm', 'menu'])
  expect(run([{ type: 'down', at }, { type: 'hold' }, { type: 'move', at: { x: 0, y: 9 } }, { type: 'move', at: { x: 0, y: 40 } }, { type: 'up' }])).toEqual([
    'arm',
    'pickup',
    'drag',
    'drop',
  ])
  expect(run([{ type: 'down', at }, { type: 'hold' }, { type: 'move', at: { x: 0, y: 30 } }, { type: 'cancel' }])).toEqual(['arm', 'pickup', 'end'])
  expect(run([{ type: 'down', at }, { type: 'move', at: { x: 20, y: 0 } }, { type: 'hold' }, { type: 'up' }])).toEqual(['abort'])
})

test('the list scrolls by itself while a picked up row sits near its top or bottom edge', () => {
  expect(edgeScroll(300, 0, 600)).toBe(0)
  expect(edgeScroll(EDGE_ZONE - 1, 0, 600)).toBeLessThan(0)
  expect(edgeScroll(0, 0, 600)).toBeLessThan(edgeScroll(EDGE_ZONE - 1, 0, 600))
  expect(edgeScroll(600 - EDGE_ZONE + 1, 0, 600)).toBeGreaterThan(0)
  expect(edgeScroll(600, 0, 600)).toBeGreaterThan(edgeScroll(600 - EDGE_ZONE + 1, 0, 600))
  const r = rig(threeFolders)
  const held = harness(r, { type: 'folder', id: 'c' }, ['a', 'b', 'c'])
  held.gesture.input({ type: 'down', at: { x: 0, y: 120 } })
  held.gesture.input({ type: 'hold' })
  held.gesture.input({ type: 'move', at: { x: 0, y: 150 } })
  held.gesture.input({ type: 'move', at: { x: 0, y: 590 } })
  held.timers.fire(16)
  expect(held.scrolls.length).toBe(1)
  expect(held.scrolls[0]).toBeGreaterThan(0)
  held.gesture.input({ type: 'up' })
  expect(held.timers.pending()).toEqual([])
})

test('hovering a collapsed folder while carrying a row opens it after a pause', () => {
  const r = rig({ ...threeFolders, conversations: [conversation(1)] })
  const held = harness(r, { type: 'conversation', id: ulid(1) }, ['a', 'b', 'c'], ['b'])
  held.gesture.input({ type: 'down', at: { x: 0, y: 140 } })
  held.gesture.input({ type: 'hold' })
  held.gesture.input({ type: 'move', at: { x: 0, y: 110 } })
  held.gesture.input({ type: 'move', at: { x: 0, y: 75 } })
  expect(held.timers.pending()).toContain(DWELL_OPEN_MS)
  held.timers.fire(DWELL_OPEN_MS)
  expect(held.opened).toEqual(['b'])
  held.gesture.input({ type: 'move', at: { x: 0, y: 125 } })
  expect(held.timers.pending()).not.toContain(DWELL_OPEN_MS)
})

test('dropping a carried conversation on a folder or on the ungrouped label makes the same calls as the web drag', async () => {
  const web = rig({ conversations: [conversation(1), conversation(2)], folders: [folder('a', 'A')], placements: [placed(2, 'a', 0)] })
  fireEvent.dragStart(must(web.view.queryByTestId(`row-${ulid(1)}`)))
  fireEvent.dragOver(must(folderOf(web, 'a')))
  fireEvent.drop(must(folderOf(web, 'a')))
  await web.settle()
  const phone = rig({ conversations: [conversation(1), conversation(2)], folders: [folder('a', 'A')], placements: [placed(2, 'a', 0)] })
  const slots: Slot[] = [
    { kind: 'folder', id: 'a', top: 0, height: HEIGHT },
    { kind: 'root', id: '', top: HEIGHT, height: HEIGHT },
  ]
  const found = targetAt(phone.state, { type: 'conversation', id: ulid(1) }, slots, { top: 0, height: 600, scroll: 0 }, 25)
  expect(found?.target).toEqual({ kind: 'folder', id: 'a', edge: 'into' })
  const action = dropOf(phone.state, { type: 'conversation', id: ulid(1) }, must(found).target)
  expect(hoverOf(phone.state, { type: 'conversation', id: ulid(1) }, must(found).target)).toBe('drop')
  await (await import('../../src/list/drop')).perform(arrangeDeps(phone), must(action))
  await phone.settle()
  expect(arrangeCalls(phone)).toEqual(arrangeCalls(web))
  const deps = arranger(arrangeDeps(phone))
  expect(typeof deps.moveFolder).toBe('function')
})
