import type { AdapterKv, AdapterRefs, ReadStateEntry } from '@scherff/sdk'
import { join } from 'node:path'
import { alarmsConfigSchema, retentionConfigSchema } from '../config/hub-config'
import type { RetentionConfig } from '../config/hub-config'
import type { Clock } from '../util/clock'
import { alarmRepo } from './alarms'
import type { AlarmRepo } from './alarms'
import { actionRepo } from './actions'
import type { ActionRepo } from './actions'
import { conversationRepo } from './conversations'
import type { ConversationRepo } from './conversations'
import { openDb, protectFiles } from './db'
import type { Dialect } from './dialect'
import { eventRepo } from './events'
import type { EventRepo } from './events'
import { heldRepo } from './held'
import type { HeldRepo } from './held'
import { interactionRepo } from './interactions'
import type { InteractionRepo } from './interactions'
import { fileRepo } from './files'
import type { FileRepo } from './files'
import { kvFor } from './kv'
import { machineRepo } from './machines'
import type { MachineRepo } from './machines'
import { machineSessionRepo } from './machine-sessions'
import type { MachineSessionRepo } from './machine-sessions'
import { migrate } from './migrate'
import { messageRepo } from './messages'
import type { MessageRepo } from './messages'
import { readState } from './read-state'
import { refsFor } from './refs'
import { sweepAll } from './retention'
import { toolkitTokenRepo } from './toolkit-tokens'
import type { ToolkitTokenRepo } from './toolkit-tokens'
import { settingsRepo } from './settings'
import type { SettingsRepo } from './settings'

export interface OpenStoreOptions {
  url: string
  home: string
  clock: Clock
  retention?: RetentionConfig
  alarmRunsDays?: number | null
}

export interface Store {
  dialect: Dialect
  conversations: ConversationRepo
  messages: MessageRepo
  actions: ActionRepo
  alarms: AlarmRepo
  settings: SettingsRepo
  files: FileRepo
  held: HeldRepo
  interactions: InteractionRepo
  events: EventRepo
  machines: MachineRepo
  toolkitTokens: ToolkitTokenRepo
  machineSessions: MachineSessionRepo
  refs(adapterId: string): AdapterRefs
  kv(adapterId: string): AdapterKv
  readState(): Promise<ReadStateEntry[]>
  sweep(now: number): Promise<void>
  onSweep(listener: () => Promise<void>): void
  close(): Promise<void>
}

export async function openStore(options: OpenStoreOptions): Promise<Store> {
  const retention = options.retention ?? retentionConfigSchema.parse({})
  const alarmRunsDays = options.alarmRunsDays === undefined ? alarmsConfigSchema.parse({}).runsDays : options.alarmRunsDays
  const db = await openDb(options.url, options.home)
  try {
    await migrate(db)
  } catch (e) {
    await db.sql.close()
    throw e
  }
  const listeners: (() => Promise<void>)[] = []
  const filesDir = join(options.home, 'files')
  const alarms = alarmRepo(db)
  return {
    dialect: db.dialect,
    conversations: conversationRepo(db),
    messages: messageRepo(db),
    actions: actionRepo(db),
    alarms,
    settings: settingsRepo(db),
    files: fileRepo(db, options.home, options.clock),
    held: heldRepo(db),
    interactions: interactionRepo(db),
    events: eventRepo(db),
    machines: machineRepo(db),
    toolkitTokens: toolkitTokenRepo(db),
    machineSessions: machineSessionRepo(db),
    refs: (adapterId) => refsFor(db, adapterId),
    kv: (adapterId) => kvFor(db, adapterId, options.clock),
    readState: readState(db),
    async sweep(now) {
      await sweepAll(db, filesDir, retention, alarmRunsDays, now)
      for (const listener of listeners) await listener()
    },
    onSweep(listener) {
      listeners.push(listener)
    },
    async close() {
      protectFiles(db)
      await db.sql.close()
    },
  }
}
