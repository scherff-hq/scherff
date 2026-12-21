import type { IntentResult } from '@scherff/sdk'
import type { Intent } from '@scherff/sdk'
import type { EventBus } from '../bus/event-bus'
import type { Records } from '../bus/records'
import type { QueueConfig } from '../config/hub-config'
import type { SessionFlow } from '../flow/session-flow'
import type { Links } from '../links/links'
import type { SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Machine } from '../wire/machine-registry'
import { FilesOut } from './files-out'
import { HeldQueue } from './held-queue'
import { closeAction, heldDeleteAction, heldSendNowAction, resumeAction, subagentsAction } from './session-actions'
import { compactAction, terminalAction } from './terminal'
import { TermStreams } from './term-streams'
import { UserInput } from './user-input'
import type { ActionHandlers, InputDeps } from './common'
import type { FlowExtension } from '../flow/session-flow'

export interface IntentHandlers {
  userMessage(intent: Extract<Intent, { type: 'userMessage' }>, origin: string): Promise<IntentResult>
  userEdit(intent: Extract<Intent, { type: 'userEdit' }>): Promise<IntentResult>
  uploadFile(intent: Extract<Intent, { type: 'uploadFile' }>, origin: string): Promise<IntentResult>
  sendFiles(intent: Extract<Intent, { type: 'sendFiles' }>, origin: string): Promise<IntentResult>
  readMark(intent: Extract<Intent, { type: 'readMark' }>): Promise<IntentResult>
  readMarkMany(intent: Extract<Intent, { type: 'readMarkMany' }>): Promise<IntentResult>
}

export interface InputOptions {
  store: Store
  records: Records
  directory: SessionDirectory
  bus: EventBus
  clock: Clock
  queue: QueueConfig
  flow: SessionFlow
  links: Links
  machines: () => Promise<Machine[]>
  log: (scope: string) => (e: unknown) => void
  termIdleMs?: number
}

export interface Input {
  intents: IntentHandlers
  actions: ActionHandlers
  user: UserInput
  held: HeldQueue
  term: TermStreams
  deps: InputDeps
  attach(): () => void
}

function heldExtension(deps: InputDeps, flow: SessionFlow, held: HeldQueue): FlowExtension {
  const dropLater = (s: { key: string; conversationId?: string }): Promise<void> => {
    const id = s.conversationId
    return id === undefined ? Promise.resolve() : flow.serial(s.key, () => held.drop(id))
  }
  return {
    afterDone: async (s) => {
      await held.deliver(s)
    },
    onTooLong: async (s) => {
      if (s.conversationId !== undefined) await held.stall(s.conversationId)
    },
    onMachineOffline: async (s) => {
      if (s.conversationId !== undefined && !deps.isOnline(s.machineId) && (await held.count(s.conversationId)) > 0) held.keep(s.conversationId)
    },
    onMachineBack: async (s, state) => {
      const id = s.conversationId
      if (id === undefined) return
      if (held.release(id) && state === 'ended') await dropLater(s)
      else if (state === 'alive' && s.status === 'idle') {
        await flow.serial(s.key, async () => {
          await held.deliver(s)
        })
      }
    },
    onEnded: async (s) => {
      if (s.conversationId !== undefined && !held.isKept(s.conversationId)) await dropLater(s)
    },
    onRolledOver: async (s, successorId) => {
      if (s.conversationId !== undefined) await held.transfer(s.conversationId, successorId)
    },
    onRolloverFailed: async (s) => {
      if (s.conversationId !== undefined && !s.connected) await held.drop(s.conversationId)
    },
  }
}

function attachLinks(links: Links, files: FilesOut, term: TermStreams, failure: (e: unknown) => void): () => void {
  const agent = (machineId: string, msg: Parameters<TermStreams['onAgent']>[1]): void => {
    term.onAgent(machineId, msg).catch(failure)
  }
  const stops = [
    links.onMessage('fileOffer', (machineId, msg) => {
      files.deliver(machineId, msg).catch(failure)
    }),
    links.onMessage('termData', agent),
    links.onMessage('termReset', agent),
    links.onMessage('termEnd', agent),
    links.onGone((machineId) => {
      term.machineGone(machineId).catch(failure)
    }),
  ]
  return () => {
    for (const stop of stops) stop()
  }
}

function inputDeps(options: InputOptions): InputDeps {
  const { flow, links } = options
  return {
    store: options.store,
    records: options.records,
    directory: options.directory,
    clock: options.clock,
    queue: options.queue,
    serial: (key, fn) => flow.serial(key, fn),
    isOnline: (machineId) => links.isOnline(machineId),
    machineName: async (machineId) => (await options.machines()).find((m) => m.id === machineId)?.name ?? machineId,
    command: (machineId, name, args) => links.command(machineId, name, args),
    log: options.log,
  }
}

export async function createInput(options: InputOptions): Promise<Input> {
  const deps = inputDeps(options)
  const held = await HeldQueue.load(deps)
  const user = new UserInput(deps, held)
  const files = new FilesOut(deps)
  const term = new TermStreams({
    bus: options.bus,
    directory: options.directory,
    clock: options.clock,
    isOnline: deps.isOnline,
    command: deps.command,
    log: options.log,
    ...(options.termIdleMs === undefined ? {} : { idleMs: options.termIdleMs }),
  })
  options.flow.extend(heldExtension(deps, options.flow, held))
  return {
    intents: {
      userMessage: (intent, origin) => user.userMessage(intent, origin),
      userEdit: (intent) => user.userEdit(intent),
      uploadFile: (intent, origin) => user.uploadFile(intent, origin),
      sendFiles: (intent, origin) => user.sendFiles(intent, origin),
      readMark: (intent) => user.readMark(intent),
      readMarkMany: (intent) => user.readMarkMany(intent),
    },
    actions: {
      'held.delete': heldDeleteAction(deps, held),
      'held.sendNow': heldSendNowAction(deps, held),
      'session.resume': resumeAction(deps),
      'session.close': closeAction(deps),
      'session.subagents': subagentsAction(deps),
      'session.terminal': terminalAction(deps),
      'session.compact': compactAction(deps),
    },
    user,
    held,
    term,
    deps,
    attach: () => attachLinks(options.links, files, term, options.log('input')),
  }
}
