import { FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import type { DashboardAction } from '../actions'
import type { PluginDashboardButton } from '../dashboard'
import type { Ulid } from '../ids'
import type { IntentResult } from '../intents'
import type { Conversation, Message } from '../model'
import type { PluginHandle, PluginSessionRequest } from '../plugin'

export interface ContractSessions {
  offlineMachineId: string
  unknownMachineId: string
  cwd: string
  arrange(outcome: 'starts' | 'times_out'): void
  launches(): number
  delivered(): string[]
}

export interface ContractTarget {
  handle: PluginHandle
  pluginId: string
  machineId: string
  invoke(kind: string, payload?: unknown, plugin?: string): Promise<IntentResult>
  agentSays(machineId: string, kind: string, payload: unknown): Promise<void>
  agentReceived(machineId: string): { kind: string; payload: unknown }[]
  buttons(): Promise<PluginDashboardButton[]>
  messageOf(messageId: Ulid): Promise<Message | undefined>
  conversationOf(conversationId: Ulid): Promise<Conversation | undefined>
  sessions: ContractSessions
  controlConversationId: Ulid
  foreign: {
    sessionConversationId: Ulid
    otherPluginConversationId: Ulid
    sessionMessageId: Ulid
    otherPluginMessageId: Ulid
  }
}

export interface ContractCase {
  name: string
  run: (target: ContractTarget) => Promise<void>
}

const MISSING: Ulid = '01J00000000000000000000999'

function same(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`)
}

function refused(result: { ok: boolean; code?: string }, code: string, what: string): void {
  same({ ok: result.ok, code: result.code }, { ok: false, code }, what)
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20))
}

function ownButton(target: ContractTarget, kind: string): DashboardAction {
  return { action: { type: 'plugin.action', plugin: target.pluginId, kind }, label: { text: 'Go' } }
}

async function fails(work: () => unknown): Promise<boolean> {
  try {
    await work()
    return false
  } catch {
    return true
  }
}

async function ownConversation(target: ContractTarget): Promise<Conversation> {
  return target.handle.conversations.open({ title: 'Topic' })
}

async function postOne(target: ContractTarget, conversationId: Ulid, text: string): Promise<Ulid> {
  const posted = await target.handle.post(conversationId, { blocks: [{ type: 'markdown', text }], notify: false })
  if (!posted.ok) throw new Error(`post refused with ${posted.code}`)
  return posted.messageId
}

function sessionRequest(target: ContractTarget, over: Partial<PluginSessionRequest> = {}): PluginSessionRequest {
  return { machineId: target.machineId, cwd: target.sessions.cwd, name: 'topic', prompt: 'carry on', files: [], ...over }
}

export const pluginContractCases: ContractCase[] = [
  {
    name: 'opens a plugin conversation owned by the plugin',
    async run(target) {
      const opened = await ownConversation(target)
      same([opened.kind, opened.plugin, opened.title, opened.status], ['plugin', target.pluginId, 'Topic', 'open'], 'opened')
      same((await target.conversationOf(opened.id))?.id, opened.id, 'stored')
    },
  },
  {
    name: 'posts, edits and deletes its own message with the plugin as author',
    async run(target) {
      const opened = await ownConversation(target)
      const id = await postOne(target, opened.id, 'one')
      same((await target.messageOf(id))?.author, { kind: 'plugin', plugin: target.pluginId }, 'author')
      same(await target.handle.edit(id, { blocks: [{ type: 'markdown', text: 'two' }] }), { ok: true }, 'edit')
      const edited = await target.messageOf(id)
      same(edited?.blocks, [{ type: 'markdown', text: 'two' }], 'edited blocks')
      same(edited?.editedAt !== undefined, true, 'editedAt')
      same(await target.handle.delete(id), { ok: true }, 'delete')
      same((await target.messageOf(id))?.deletedAt !== undefined, true, 'deletedAt')
    },
  },
  {
    name: 'posts into the control conversation',
    async run(target) {
      const id = await postOne(target, target.controlConversationId, 'notice')
      same((await target.messageOf(id))?.conversationId, target.controlConversationId, 'control message')
    },
  },
  {
    name: 'refuses to post into a session, a foreign plugin or an unknown conversation',
    async run(target) {
      const post = { blocks: [{ type: 'markdown' as const, text: 'x' }], notify: false }
      refused(await target.handle.post(target.foreign.sessionConversationId, post), 'not_supported', 'session')
      refused(await target.handle.post(target.foreign.otherPluginConversationId, post), 'not_supported', 'other plugin')
      refused(await target.handle.post(MISSING, post), 'invalid_command', 'unknown')
    },
  },
  {
    name: 'refuses to edit or delete a message it did not write',
    async run(target) {
      const edit = { blocks: [{ type: 'markdown' as const, text: 'x' }] }
      refused(await target.handle.edit(target.foreign.sessionMessageId, edit), 'not_supported', 'edit session message')
      refused(await target.handle.edit(target.foreign.otherPluginMessageId, edit), 'not_supported', 'edit other plugin message')
      refused(await target.handle.delete(target.foreign.otherPluginMessageId), 'not_supported', 'delete other plugin message')
      refused(await target.handle.edit(MISSING, edit), 'invalid_command', 'edit unknown')
      refused(await target.handle.delete(MISSING), 'invalid_command', 'delete unknown')
    },
  },
  {
    name: 'closes and reopens only its own conversations',
    async run(target) {
      const opened = await ownConversation(target)
      same(await target.handle.conversations.close(opened.id), { ok: true }, 'close')
      same((await target.conversationOf(opened.id))?.status, 'closed', 'closed')
      same(await target.handle.conversations.reopen(opened.id), { ok: true }, 'reopen')
      same((await target.conversationOf(opened.id))?.status, 'open', 'reopened')
      refused(await target.handle.conversations.close(target.foreign.sessionConversationId), 'not_supported', 'close session')
      refused(await target.handle.conversations.reopen(target.foreign.otherPluginConversationId), 'not_supported', 'reopen other plugin')
      refused(await target.handle.conversations.close(MISSING), 'invalid_command', 'close unknown')
    },
  },
  {
    name: 'accepts only buttons that fire its own actions',
    async run(target) {
      const opened = await ownConversation(target)
      const posted = await target.handle.post(opened.id, { blocks: [{ type: 'markdown', text: 'b' }], buttons: [[ownButton(target, 'close')]], notify: false })
      if (!posted.ok) throw new Error('own button refused')
      same(
        (await target.messageOf(posted.messageId))?.actions.flat().map((b) => b.action),
        [{ type: 'plugin.action', plugin: target.pluginId, kind: 'close' }],
        'stored',
      )
      const foreign: DashboardAction = { action: { type: 'plugin.action', plugin: 'someone-else', kind: 'close' }, label: { text: 'No' } }
      const other: DashboardAction = { action: { type: 'settings.mode', mode: 'desk' }, label: { text: 'No' } }
      refused(
        await target.handle.post(opened.id, { blocks: [{ type: 'markdown', text: 'b' }], buttons: [[foreign]], notify: false }),
        'not_supported',
        'foreign plugin',
      )
      refused(
        await target.handle.post(opened.id, { blocks: [{ type: 'markdown', text: 'b' }], buttons: [[other]], notify: false }),
        'not_supported',
        'other action',
      )
    },
  },
  {
    name: 'stores a file under the core limit and refuses a larger one',
    async run(target) {
      const put = await target.handle.files.put(new Uint8Array([1, 2, 3]), 'a.txt', 'text/plain')
      if (!put.ok) throw new Error('put refused')
      same([put.file.name, put.file.size, put.file.mime], ['a.txt', 3, 'text/plain'], 'file ref')
      const big = await target.handle.files.put(new Uint8Array(FILE_PUT_MAX_BYTES + 1), 'big.bin', 'application/octet-stream')
      same(big, { ok: false, code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } }, 'too large')
    },
  },
  {
    name: 'dispatches actions by plugin and kind and survives a throwing handler',
    async run(target) {
      const seen: unknown[] = []
      target.handle.actions({
        ping: (payload) => {
          seen.push(payload)
          return { ok: true }
        },
        boom: () => {
          throw new Error('handler failed')
        },
      })
      same(await target.invoke('ping', { a: 1 }), { ok: true }, 'ping')
      same(seen, [{ a: 1 }], 'payload')
      refused(await target.invoke('missing'), 'not_supported', 'unknown kind')
      refused(await target.invoke('ping', {}, 'someone-else'), 'not_supported', 'unknown plugin')
      refused(await target.invoke('boom'), 'internal', 'throwing handler')
      same(await target.invoke('ping', { a: 2 }), { ok: true }, 'next call')
      same(seen, [{ a: 1 }, { a: 2 }], 'later payload')
    },
  },
  {
    name: 'receives agent messages by kind and sends to an online agent only',
    async run(target) {
      const got: [string, unknown][] = []
      target.handle.onAgent('hello', (machineId, payload) => {
        got.push([machineId, payload])
      })
      target.handle.onAgent('bad', () => {
        throw new Error('handler failed')
      })
      await target.agentSays(target.machineId, 'hello', { x: 1 })
      await target.agentSays(target.machineId, 'nope', { x: 2 })
      await target.agentSays(target.machineId, 'bad', {})
      await target.agentSays(target.machineId, 'hello', { x: 3 })
      await settle()
      same(
        got,
        [
          [target.machineId, { x: 1 }],
          [target.machineId, { x: 3 }],
        ],
        'agent messages',
      )
      same(target.handle.sendAgent(target.machineId, 'down', { y: 2 }), true, 'send online')
      await settle()
      same(target.agentReceived(target.machineId), [{ kind: 'down', payload: { y: 2 } }], 'received by agent')
      same(target.handle.sendAgent('offline-machine', 'down', {}), false, 'send offline')
    },
  },
  {
    name: 'sets, replaces and clears its dashboard buttons',
    async run(target) {
      target.handle.dashboardButtons([{ id: 'a', label: { text: 'A' }, action: ownButton(target, 'a').action }])
      await settle()
      same(
        (await target.buttons()).map((b) => [b.plugin, b.id]),
        [[target.pluginId, 'a']],
        'one button',
      )
      target.handle.dashboardButtons([
        { id: 'b', label: { text: 'B' }, action: ownButton(target, 'b').action },
        { id: 'c', label: { text: 'C' }, action: ownButton(target, 'c').action },
      ])
      await settle()
      same(
        (await target.buttons()).map((b) => b.id),
        ['b', 'c'],
        'replaced',
      )
      same(
        await fails(() => {
          target.handle.dashboardButtons([{ id: 'x', label: { text: 'X' }, action: { type: 'plugin.action', plugin: 'someone-else', kind: 'x' } }])
        }),
        true,
        'foreign action',
      )
      same(
        await fails(() => {
          target.handle.dashboardButtons(
            Array.from({ length: 9 }, (_, i) => ({ id: `n${String(i)}`, label: { text: 'N' }, action: ownButton(target, 'n').action })),
          )
        }),
        true,
        'too many',
      )
      target.handle.dashboardButtons([])
      await settle()
      same(await target.buttons(), [], 'cleared')
    },
  },
  {
    name: 'starts a session on a machine and folder and delivers the prompt as its first message',
    async run(target) {
      target.sessions.arrange('starts')
      const started = await target.handle.startSession(sessionRequest(target))
      if (!started.ok) throw new Error(`start refused with ${started.code}`)
      same(target.sessions.launches(), 1, 'launches')
      same((await target.conversationOf(started.conversationId))?.kind, 'session', 'session conversation')
      same(target.sessions.delivered(), ['carry on'], 'first message')
    },
  },
  {
    name: 'turns its own conversation into the session when asked to',
    async run(target) {
      target.sessions.arrange('starts')
      const own = await ownConversation(target)
      const started = await target.handle.startSession(sessionRequest(target, { conversationId: own.id }))
      same(started, { ok: true, conversationId: own.id }, 'started')
      const after = await target.conversationOf(own.id)
      same([after?.kind, after?.title, after?.machineId, after?.cwd], ['session', 'Topic', target.machineId, target.sessions.cwd], 'session conversation')
      same(target.sessions.delivered(), ['carry on'], 'first message')
      const post = { blocks: [{ type: 'markdown' as const, text: 'x' }], notify: false }
      refused(await target.handle.post(own.id, post), 'not_supported', 'post after the hand over')
    },
  },
  {
    name: 'refuses to turn a foreign, closed or unknown conversation into a session',
    async run(target) {
      target.sessions.arrange('starts')
      const into = (conversationId: Ulid) => target.handle.startSession(sessionRequest(target, { conversationId }))
      const closed = await ownConversation(target)
      await target.handle.conversations.close(closed.id)
      refused(await into(target.foreign.otherPluginConversationId), 'not_supported', 'other plugin')
      refused(await into(target.foreign.sessionConversationId), 'not_supported', 'session')
      refused(await into(closed.id), 'invalid_command', 'closed')
      refused(await into(MISSING), 'invalid_command', 'unknown')
      same(target.sessions.launches(), 0, 'launches')
    },
  },
  {
    name: 'refuses a session start for a bad request, an offline machine or an unknown machine without launching',
    async run(target) {
      target.sessions.arrange('starts')
      const field = async (over: Partial<PluginSessionRequest>) => {
        const result = await target.handle.startSession(sessionRequest(target, over))
        return { ok: result.ok, code: result.ok ? undefined : result.code, params: result.ok ? undefined : result.params }
      }
      same(await field({ cwd: '' }), { ok: false, code: 'invalid_command', params: { field: 'cwd' } }, 'cwd')
      same(await field({ prompt: '' }), { ok: false, code: 'invalid_command', params: { field: 'prompt' } }, 'prompt')
      same(await field({ machineId: '' }), { ok: false, code: 'invalid_command', params: { field: 'machineId' } }, 'machineId')
      same(
        await field({ files: [{ fileId: MISSING, name: 'x.txt', size: 1, mime: 'text/plain' }] }),
        { ok: false, code: 'invalid_command', params: { field: 'files' } },
        'files',
      )
      refused(await target.handle.startSession(sessionRequest(target, { machineId: target.sessions.offlineMachineId })), 'offline', 'offline')
      refused(await target.handle.startSession(sessionRequest(target, { machineId: target.sessions.unknownMachineId })), 'no_machine', 'unknown')
      same(target.sessions.launches(), 0, 'launches')
    },
  },
  {
    name: 'answers not_ready and delivers nothing when the session does not start in time',
    async run(target) {
      target.sessions.arrange('times_out')
      refused(await target.handle.startSession(sessionRequest(target)), 'not_ready', 'timeout')
      same(target.sessions.delivered(), [], 'nothing delivered')
    },
  },
  {
    name: 'exposes a clock',
    run(target) {
      same(typeof target.handle.clock.now(), 'number', 'now')
      return Promise.resolve()
    },
  },
]
