import type { z } from 'zod'
import type { dashboardPatchSchema } from './dashboard'
import type { DashboardState } from './schemas'

export type DashboardPatch = z.infer<typeof dashboardPatchSchema>

interface ListPatch<T> {
  put: T[]
  ids?: string[] | undefined
}

const LISTS = new Set(['alarms', 'jobs'])

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const idsOf = (list: { id: string }[]): string[] => list.map((entry) => entry.id)

function listPatch<T extends { id: string }>(before: T[], after: T[]): ListPatch<T> | undefined {
  const known = new Map(before.map((entry) => [entry.id, entry]))
  const put = after.filter((entry) => !same(known.get(entry.id), entry))
  if (!same(idsOf(before), idsOf(after))) return { put, ids: idsOf(after) }
  return put.length === 0 ? undefined : { put }
}

function patchedList<T extends { id: string }>(list: T[], patch: ListPatch<T> | undefined): T[] {
  if (patch === undefined) return list
  const entries = new Map([...list, ...patch.put].map((entry) => [entry.id, entry]))
  return (patch.ids ?? idsOf(list)).flatMap((id) => entries.get(id) ?? [])
}

export function boardPatch(before: DashboardState, after: DashboardState): DashboardPatch {
  const old = new Map<string, unknown>(Object.entries(before))
  const fresh = new Map<string, unknown>(Object.entries(after).filter(([, value]) => value !== undefined))
  const alarms = listPatch(before.alarms, after.alarms)
  const jobs = listPatch(before.jobs, after.jobs)
  return {
    set: Object.fromEntries([...fresh].filter(([key, value]) => !LISTS.has(key) && !same(old.get(key), value))),
    unset: [...old.keys()].filter((key) => !fresh.has(key)),
    lists: { ...(alarms === undefined ? {} : { alarms }), ...(jobs === undefined ? {} : { jobs }) },
  }
}

export function patchedBoard(board: DashboardState, patch: DashboardPatch): DashboardState {
  const kept = Object.entries(board).filter(([key]) => !patch.unset.includes(key))
  const lists = { alarms: patchedList(board.alarms, patch.lists.alarms), jobs: patchedList(board.jobs, patch.lists.jobs) }
  return { ...Object.fromEntries(kept), ...patch.set, ...lists } as DashboardState
}
