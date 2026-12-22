import type { Hello } from '@scherff/protocol'
import type { FlowExtension, SessionFlow } from '../flow/session-flow'
import type { ActionHandlers } from '../input/common'
import type { UserInput } from '../input/user-input'
import type { Links } from '../links/links'
import { hubKey } from '../sessions/directory'
import type { SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import type { Records } from '../bus/records'
import type { PermissionGuard } from './guard'
import { InteractionStore } from './interaction-store'
import { Permissions } from './permissions'
import { Questions } from './questions'

export interface InteractionsOptions {
  store: Store
  records: Records
  directory: SessionDirectory
  clock: Clock
  flow: SessionFlow
  links: Links
  user: UserInput
  guard?: PermissionGuard
  log: (scope: string) => (e: unknown) => void
}

export interface Interactions {
  permissions: Permissions
  questions: Questions
  actions: ActionHandlers
  store: InteractionStore
  onAutoAcceptChange(listener: () => void): void
  attach(): () => void
}

function extensionFor(permissions: Permissions, questions: Questions): FlowExtension {
  return {
    onHook: async (s, hook) => {
      await permissions.onHook(s, hook)
      return questions.onAskHook(s, hook)
    },
    onPermission: (s, request) => permissions.onRequest(s, request),
    onMachineOffline: async (s) => {
      await permissions.closeAll(s, 'machine_gone')
      await questions.onMachineOffline(s)
    },
    onEnded: async (s) => {
      await permissions.closeAll(s, 'session_ended')
      await questions.onEnded(s)
    },
    onMachineBack: async (s, state) => {
      if (state === 'ended') await permissions.closeAll(s, 'session_ended')
      await questions.onMachineBack(s, state)
    },
  }
}

export async function createInteractions(options: InteractionsOptions): Promise<Interactions> {
  const { flow, links } = options
  const deps = {
    store: options.store,
    records: options.records,
    directory: options.directory,
    clock: options.clock,
    serial: (key: string, fn: () => Promise<void>) => flow.serial(key, fn),
    isOnline: (machineId: string) => links.isOnline(machineId),
    command: links.command.bind(links),
    log: options.log,
  }
  const store = await InteractionStore.load(options.store)
  const permissions = new Permissions(deps, store, options.guard)
  const questions = new Questions(deps, store)
  flow.extend(extensionFor(permissions, questions))
  options.user.extend({ text: (s, text, messageId) => questions.text(s, text, messageId) })
  const failure = options.log('interact')
  const unreported = async (machineId: string, hello: Hello): Promise<void> => {
    const at = options.clock.now()
    const present = new Set(hello.sessions.map((s) => s.tag))
    const live = new Set(hello.sessions.filter((s) => s.connected && s.status !== 'ended').map((s) => s.tag))
    const listed = new Set((hello.permissions ?? []).map((p) => `${p.tag}\n${p.request.request_id}`))
    for (const row of await options.store.interactions.all()) {
      if (row.machineId !== machineId) continue
      if (!present.has(row.tag)) {
        await flow.serial(hubKey(row.machineId, row.tag), async () => {
          await (row.kind === 'permission' ? permissions : questions).closeById(row.id, 'session_ended')
        })
        continue
      }
      if (row.kind !== 'permission' || row.createdAt > at || !live.has(row.tag)) continue
      await flow.serial(hubKey(row.machineId, row.tag), async () => {
        const entry = await store.permission(row.id)
        if (entry !== undefined && !listed.has(`${row.tag}\n${entry.data.requestId}`)) await permissions.closeById(row.id, 'answered_in_terminal')
      })
    }
  }
  return {
    attach: () =>
      links.onMessage('hello', (machineId, hello) => {
        unreported(machineId, hello).catch(failure)
      }),
    onAutoAcceptChange: (listener) => {
      permissions.onAutoAcceptChange(listener)
    },
    permissions,
    questions,
    store,
    actions: {
      'permission.verdict': (a) => permissions.verdict(a.permissionId, a.verdict),
      'permission.choose': (a) => permissions.choose(a.permissionId, a.optionId),
      'permission.always': (a) => permissions.always(a.permissionId),
      'session.autoAccept': (a) => permissions.setAutoAccept(a.conversationId, a.on),
      'question.pick': (a) => questions.pick(a.askId, a.index, a.option),
      'question.toggle': (a) => questions.toggle(a.askId, a.index, a.option),
      'question.submit': (a) => questions.submit(a.askId, a.index),
    },
  }
}
