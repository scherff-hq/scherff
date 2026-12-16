import { isSingleLine } from '@scherff/protocol'
import type { CommandArgs } from '@scherff/protocol'
import type { Block, TerminalInput, Ulid } from '@scherff/sdk'
import type { HubSession } from '../sessions/directory'
import { failureOf, inputVerdict, liveSession, OK, refuse, say } from './common'
import type { ActionHandler, InputDeps, Refusal } from './common'

const COMPACT_COMMAND = '/compact'

type TerminalArgs = Omit<CommandArgs<'terminal'>, 'tag'>

type Typed = { kind: 'typed'; ok: boolean; screen: string } | { kind: 'no_pane' } | { kind: 'refused'; refusal: Refusal }

async function typeInto(deps: InputDeps, s: HubSession, args: TerminalArgs): Promise<Typed> {
  try {
    const reply = await deps.command(s.machineId, 'terminal', { tag: s.tag, ...args })
    if ('noPane' in reply) return { kind: 'no_pane' }
    return { kind: 'typed', ok: reply.ok, screen: reply.screen ?? '' }
  } catch (e) {
    return { kind: 'refused', refusal: failureOf(e, deps.log('terminal')) }
  }
}

function argsOf(input: TerminalInput): TerminalArgs {
  return {
    ...(input.run === undefined ? {} : { type: input.run }),
    ...(input.typed === undefined ? {} : { text: input.typed }),
    ...(input.keys === undefined ? {} : { keys: input.keys }),
    ...(input.screen === undefined ? {} : { screen: input.screen }),
  }
}

function resolve(deps: InputDeps, conversationId: string, capability: 'terminal' | 'compact'): HubSession | Refusal {
  const s = deps.directory.byConversation(conversationId)
  if (s === undefined) return refuse('action_stale')
  if (!deps.directory.providers.capabilitiesOf(s.machineId, s.provider)[capability]) return refuse('not_supported', { provider: s.provider })
  const live = liveSession(deps.directory, conversationId)
  if (live === undefined) return refuse('session_ended')
  return deps.isOnline(live.machineId) ? live : refuse('offline')
}

async function replaceScreen(deps: InputDeps, conversationId: Ulid, id: Ulid | undefined, blocks: Block[]): Promise<boolean> {
  if (id === undefined) return false
  const old = await deps.store.messages.get(id)
  if (old === undefined || old.deletedAt !== undefined || old.conversationId !== conversationId) return false
  if (!old.blocks.some((block) => block.type === 'screen' || (block.type === 'notice' && block.code === 'terminal_empty'))) return false
  return (await deps.records.updateMessage(id, { blocks })) !== undefined
}

export function terminalAction(deps: InputDeps): ActionHandler<'session.terminal'> {
  return async (action) => {
    const s = resolve(deps, action.conversationId, 'terminal')
    if (!('tag' in s)) return s
    if ([action.run, action.typed].some((line) => line !== undefined && !isSingleLine(line))) return refuse('terminal_one_line')
    if (action.run !== undefined && inputVerdict(s) !== 'ok') return refuse('terminal_busy')
    const result = await typeInto(deps, s, argsOf(action))
    if (result.kind === 'refused') return result.refusal
    if (result.kind === 'no_pane') return refuse('terminal_no_pane')
    if (!result.ok) return refuse('terminal_failed')
    if (action.screen === true) {
      const blocks =
        result.screen.trim() === '' ? [{ type: 'notice' as const, code: 'terminal_empty' as const }] : [{ type: 'screen' as const, text: result.screen }]
      if (!(await replaceScreen(deps, action.conversationId, action.replaceMessageId, blocks))) await say(deps, action.conversationId, blocks)
      return OK
    }
    const text = action.run ?? action.typed ?? (action.keys ?? []).join(' ')
    await say(deps, action.conversationId, [{ type: 'notice', code: 'terminal_sent', params: { text } }])
    return OK
  }
}

export function compactAction(deps: InputDeps): ActionHandler<'session.compact'> {
  return async (action) => {
    const s = resolve(deps, action.conversationId, 'compact')
    if (!('tag' in s)) return s
    if (inputVerdict(s) !== 'ok') return refuse('compact_busy')
    const result = await typeInto(deps, s, { type: COMPACT_COMMAND })
    if (result.kind === 'refused') return result.refusal
    if (result.kind === 'no_pane') return refuse('compact_no_pane')
    if (!result.ok) return refuse('compact_failed')
    deps.directory.markBusy(s.key)
    await say(deps, action.conversationId, [
      { type: 'notice', code: 'compact_sent', params: { provider: deps.directory.providers.providerLabel(s.machineId, s.provider) } },
    ])
    return OK
  }
}
