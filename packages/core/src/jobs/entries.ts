import { JOB_LIST_MAX } from '@scherff/protocol'
import type { JobEntry } from '@scherff/sdk'
import type { Machine } from '../wire/machine-registry'
import type { JobRecord } from './record'

export function jobEntries(records: JobRecord[], machines: Machine[], isOnline: (machineId: string) => boolean): JobEntry[] {
  const entries = records
    .filter((record) => record.deletedAt === undefined)
    .map((record): JobEntry => {
      const { job, machineId } = record
      const machine = machines.find((m) => m.id === machineId)
      return {
        id: job.id,
        machineId,
        machineOnline: isOnline(machineId),
        ...(machine === undefined ? {} : { machineName: machine.name }),
        ...(record.conversationId === undefined ? {} : { conversationId: record.conversationId }),
        name: job.name,
        state: job.state,
        done: job.done,
        fail: job.fail,
        diff: job.diff,
        ...(job.total === undefined ? {} : { total: job.total }),
        ...(job.current === undefined ? {} : { current: job.current }),
        silent: job.silent,
        ...(record.archivedAt === undefined ? {} : { archivedAt: record.archivedAt }),
        startedAt: job.startedAt,
        activityAt: job.activityAt,
        updatedAt: job.updatedAt,
        ...(job.endedAt === undefined ? {} : { endedAt: job.endedAt }),
      }
    })
  const rank = (entry: JobEntry): number => (entry.state === 'running' ? 0 : 1)
  return entries.sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)).slice(0, JOB_LIST_MAX)
}
