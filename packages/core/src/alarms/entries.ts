import type { AlarmEntry } from '@scherff/sdk'
import { newestInChain } from '../sessions/titles'
import type { Alarm } from '../store/alarms'
import type { Store } from '../store/store'
import type { Machine } from '../wire/machine-registry'

type Conversations = Awaited<ReturnType<Store['conversations']['list']>>

function machineOf(alarm: Alarm, conversations: Conversations): string | undefined {
  if (alarm.target.kind === 'session') return alarm.target.machineId
  return newestInChain(conversations, alarm.target.conversationId)?.machineId
}

function creatorOf(alarm: Alarm, conversations: Conversations): AlarmEntry['createdBy'] {
  if (alarm.createdBy.kind === 'user') return { kind: 'user', via: alarm.createdVia }
  const { conversationId } = alarm.createdBy
  return { kind: 'session', title: conversations.find((c) => c.id === conversationId)?.title ?? '' }
}

function conversationOf(alarm: Alarm): string | undefined {
  if (alarm.createdBy.kind === 'session') return alarm.createdBy.conversationId
  return alarm.target.kind === 'conversation' ? alarm.target.conversationId : undefined
}

export async function alarmEntries(store: Store, machines: Machine[], isOnline: (machineId: string) => boolean): Promise<AlarmEntry[]> {
  const conversations = await store.conversations.list()
  const latest = await store.alarms.latestRuns()
  const entries: AlarmEntry[] = []
  for (const alarm of await store.alarms.list()) {
    const machineId = machineOf(alarm, conversations)
    const conversationId = conversationOf(alarm)
    const machine = machineId === undefined ? undefined : machines.find((m) => m.id === machineId)
    const last = latest.get(alarm.id)
    entries.push({
      id: alarm.id,
      title: alarm.title,
      status: alarm.status,
      ...(conversationId === undefined ? {} : { conversationId }),
      target: alarm.target.kind,
      ...(machineId === undefined ? {} : { machineId, machineOnline: isOnline(machineId) }),
      ...(machine === undefined ? {} : { machineName: machine.name }),
      createdBy: creatorOf(alarm, conversations),
      schedule: alarm.schedule,
      ...(alarm.nextRunAt === undefined ? {} : { nextRunAt: alarm.nextRunAt }),
      notifyOnFire: alarm.notifyOnFire,
      ...(alarm.archivedAt === undefined ? {} : { archivedAt: alarm.archivedAt }),
      ...(last === undefined
        ? {}
        : {
            lastRun: {
              state: last.state,
              scheduledFor: last.scheduledFor,
              late: last.late,
              skipped: last.skipped,
              ...(last.errorCode === undefined ? {} : { errorCode: last.errorCode }),
              ...(last.errorParams === undefined ? {} : { errorParams: last.errorParams }),
            },
          }),
    })
  }
  return entries
}
