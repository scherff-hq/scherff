import { expect, test } from 'bun:test'
import { boardPatch, patchedBoard } from '../src/api/dashboard-patch'
import { socketFrameSchema } from '../src/api/schemas'
import type { DashboardState, JobEntry } from '../src/api/schemas'
import { applyBoot, applyFrame, createState } from '../src/state'
import { bootPayload } from './support'

const job = (id: string, done = 0): JobEntry => ({
  id,
  machineId: 'm1',
  name: `Job ${id}`,
  state: 'running',
  done,
  fail: 0,
  diff: 0,
  silent: false,
  startedAt: 1,
  activityAt: 1,
  updatedAt: 1,
})

const board = (extra: Partial<DashboardState> = {}): DashboardState => ({
  mode: 'desk',
  mirror: 'text',
  sessions: [],
  machines: [],
  quota: {},
  plugins: [],
  alarms: [],
  jobs: [job('a'), job('b'), job('c')],
  ...extra,
})

test('one changed job travels alone', () => {
  const next = board({ jobs: [job('a'), job('b', 5), job('c')] })
  const patch = boardPatch(board(), next)
  expect(patch).toEqual({ set: {}, unset: [], lists: { jobs: { put: [job('b', 5)] } } })
  expect(patchedBoard(board(), patch)).toEqual(next)
})

test('added, removed and reordered entries end in the order of the hub', () => {
  const next = board({ jobs: [job('d'), job('c'), job('a', 2)] })
  const patch = boardPatch(board(), next)
  expect(patch.lists.jobs?.put.map((entry) => entry.id)).toEqual(['d', 'a'])
  expect(patchedBoard(board(), patch)).toEqual(next)
})

test('a changed section is sent whole and a vanished one is removed', () => {
  const before = board({ guard: { ready: true } })
  const next = board({ mode: 'away' })
  const patch = boardPatch(before, next)
  expect(patch).toEqual({ set: { mode: 'away' }, unset: ['guard'], lists: {} })
  expect(patchedBoard(before, patch)).toEqual(next)
})

test('patches replayed over a newer dashboard end at the newest one', () => {
  const one = board()
  const two = board({ jobs: [job('a', 1), job('b'), job('c')] })
  const three = board({ jobs: [job('d'), job('a', 2), job('c')], mode: 'away' })
  const replayed = patchedBoard(patchedBoard(three, boardPatch(one, two)), boardPatch(two, three))
  expect(replayed).toEqual(three)
})

test('a dashboard frame updates the state, moves the sequence and passes the schema', () => {
  const state = createState()
  applyBoot(state, bootPayload({ dashboard: board(), seq: 4 }))
  const next = board({ jobs: [job('a', 3), job('b'), job('c')] })
  const frame = socketFrameSchema.parse(JSON.parse(JSON.stringify({ kind: 'dashboard', seq: 9, patch: boardPatch(board(), next) })))
  applyFrame(state, frame)
  expect(state.dashboard).toEqual(next)
  expect(state.seq).toBe(9)
})
