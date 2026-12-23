import { expect, test } from 'bun:test'
import { applyBoot, createState, select } from '../src/state'
import { canOpenBeside, closePane, dropPane, openBeside, openPanes, resizePanes, restorePanes } from '../src/panes/open'
import { clampShare, fitPanes, leastSize, paneIds, parsePanes, placePanes } from '../src/panes/tree'
import type { PaneSplit } from '../src/panes/tree'
import { bootPayload, conversation } from './support'

const all = [1, 2, 3, 4, 5].map((n) => conversation(n))
const [a, b, c, d, e] = all.map((item) => item.id) as [string, string, string, string, string]

function booted(...open: string[]): ReturnType<typeof createState> {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: all }))
  for (const id of open) openBeside(state, id)
  return state
}

function rects(state: ReturnType<typeof createState>): Record<string, number[]> {
  const placed = placePanes(state.panes ?? '').panes
  return Object.fromEntries(placed.map(({ id, rect }) => [id, [rect.left, rect.top, rect.width, rect.height]]))
}

test('the first conversation opens alone and leaves no split behind', () => {
  const state = booted(a)
  expect(state.current).toBe(a)
  expect(state.panes).toBeUndefined()
})

test('two conversations share the width and four make two rows of two', () => {
  expect(rects(booted(a, b))).toEqual({ [a]: [0, 0, 0.5, 1], [b]: [0.5, 0, 0.5, 1] })
  expect(rects(booted(a, b, c, d))).toEqual({
    [a]: [0, 0, 0.5, 0.5],
    [c]: [0, 0.5, 0.5, 0.5],
    [b]: [0.5, 0, 0.5, 0.5],
    [d]: [0.5, 0.5, 0.5, 0.5],
  })
})

test('a fifth conversation takes the place of the focused one', () => {
  const state = booted(a, b, c, d)
  expect(canOpenBeside(state, e)).toBe(false)
  select(state, b)
  openBeside(state, e)
  expect(openPanes(state).sort()).toEqual([a, c, d, e].sort())
  expect(state.current).toBe(e)
})

test('selecting an open conversation only moves the focus, another one replaces the focused pane', () => {
  const state = booted(a, b)
  select(state, a)
  expect(openPanes(state)).toEqual([a, b])
  select(state, c)
  expect(openPanes(state)).toEqual([c, b])
})

test('going back to the list keeps the split', () => {
  const state = booted(a, b)
  select(state, undefined)
  expect(state.current).toBeUndefined()
  expect(openPanes(state)).toEqual([a, b])
})

test('closing panes ends with one chat and then none', () => {
  const state = booted(a, b)
  closePane(state, b)
  expect([state.current, state.panes]).toEqual([a, undefined])
  closePane(state, a)
  expect([state.current, state.panes]).toEqual([undefined, undefined])
})

test('closing a pane that is not focused keeps the focus', () => {
  const state = booted(a, b, c)
  closePane(state, a)
  expect(state.current).toBe(c)
})

test('a pane moves to the edge it is dropped on', () => {
  const state = booted(a, b)
  dropPane(state, a, b, 'bottom')
  expect(rects(state)).toEqual({ [b]: [0, 0, 1, 0.5], [a]: [0, 0.5, 1, 0.5] })
  dropPane(state, a, b, 'left')
  expect(openPanes(state)).toEqual([a, b])
})

test('dropping on the middle swaps two panes and replaces the target with a new conversation', () => {
  const state = booted(a, b)
  dropPane(state, a, b, 'center')
  expect(openPanes(state)).toEqual([b, a])
  dropPane(state, c, b, 'center')
  expect(openPanes(state)).toEqual([c, a])
})

test('a full split takes a new conversation only on the middle, but still lets its own panes move', () => {
  const state = booted(a, b, c, d)
  const before = state.panes
  dropPane(state, e, a, 'left')
  expect(state.panes).toBe(before)
  dropPane(state, d, a, 'left')
  expect(openPanes(state)).toEqual([d, a, c, b])
})

test('dropping something that is not a conversation, or a pane on itself, changes nothing', () => {
  const state = booted(a, b)
  const before = state.panes
  dropPane(state, 'folder', a, 'left')
  dropPane(state, a, a, 'left')
  expect(state.panes).toBe(before)
})

test('a share is kept inside the least size of what stands on each side', () => {
  const state = booted(a, b, c)
  const split = state.panes as PaneSplit
  expect(leastSize(split, 'row')).toBe(600)
  expect(leastSize(split, 'column')).toBe(440)
  expect(clampShare(split, 0.1, 1000)).toBeCloseTo(0.3)
  expect(clampShare(split, 0.9, 1000)).toBeCloseTo(0.7)
  expect(clampShare(split, 0.9, 400)).toBe(0.5)
  resizePanes(state, ['first'], 0.25)
  expect(rects(state)[c]).toEqual([0, 0.25, 0.5, 0.75])
})

test('a saved split comes back without the conversations that are gone', () => {
  const saved = parsePanes(JSON.stringify(booted(a, b, c).panes))
  if (saved === undefined) throw new Error('the split was not read back')
  const state = createState()
  applyBoot(state, bootPayload({ conversations: all.slice(1) }))
  restorePanes(state, saved)
  expect(openPanes(state)).toEqual([c, b])
  expect(state.current).toBe(c)
})

test('a saved split does not replace a chat that is already open', () => {
  const state = booted(d)
  restorePanes(state, { axis: 'row', share: 0.5, first: a, second: b })
  expect(openPanes(state)).toEqual([d])
})

test('a damaged saved split is ignored', () => {
  const split = (over: object): string => JSON.stringify({ axis: 'row', share: 0.5, first: a, second: b, ...over })
  expect(paneIds(parsePanes(split({})) ?? '')).toEqual([a, b])
  for (const raw of [null, '{', '1', 'null', split({ axis: 'x' }), split({ share: 1 }), split({ second: a }), split({ first: null })]) {
    expect(parsePanes(raw)).toBeUndefined()
  }
})

test('a smaller window pushes the lines back so that no pane gets under its least size', () => {
  const tree: PaneSplit = { axis: 'row', share: 0.7, first: a, second: { axis: 'column', share: 0.9, first: b, second: c } }
  expect(fitPanes(tree, 1000, 1000)).toEqual({ ...tree, second: { axis: 'column', share: 0.78, first: b, second: c } })
  expect((fitPanes(tree, 750, 1000) as PaneSplit).share).toBeCloseTo(0.6)
})
