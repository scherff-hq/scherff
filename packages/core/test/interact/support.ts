import type { CommandHandlers, PermissionRequest, SessionInfo } from '@scherff/protocol'
import type { Block, Message } from '@scherff/sdk'
import { PermissionGuard, createConnectionSecrets, createGuardSecrets, createInteractions } from '../../src/index'
import type { Interactions } from '../../src/index'
import { until } from '../support/helpers'
import { SID_A } from '../support/sessions'
import { inputRig } from '../input/support'
import type { InputRig, InputRigOptions } from '../input/support'
import { snap } from '../flow/support'
import type { StoreEnv } from '../support/stores'

export interface InteractRig extends InputRig {
  interactions: Interactions
  guard: PermissionGuard
}

export const interactDefaults: CommandHandlers = {
  verdict: () => undefined,
  answerQuestion: () => ({ result: 'sent' }),
}

export async function interactRig(env: StoreEnv, options: InputRigOptions = {}, guardFetch?: typeof fetch): Promise<InteractRig> {
  const r = await inputRig(env, options)
  const guard = new PermissionGuard({
    settings: r.store.settings,
    secrets: createGuardSecrets(env.home),
    connectionSecrets: createConnectionSecrets(env.home),
    directory: r.directory,
    log: (e) => r.logged.push(e),
    fetch: guardFetch ?? ((() => Promise.reject(new Error('no guard service'))) as unknown as typeof fetch),
  })
  const interactions = await createInteractions({
    store: r.store,
    records: r.records,
    directory: r.directory,
    clock: options.clock ?? env.clock,
    flow: r.flow,
    links: r.links,
    user: r.input.user,
    guard,
    log: () => (e) => r.logged.push(e),
  })
  interactions.attach()
  const start: InputRig['start'] = (machineId, sessions, handlers = {}) => r.start(machineId, sessions, { ...interactDefaults, ...handlers })
  return { ...r, interactions, guard, start }
}

export const PANE = '%1'

export const awaiting = (tag: string, sessionId = SID_A, over: Partial<SessionInfo> = {}): SessionInfo =>
  snap(tag, { sessionId, status: 'awaiting_answer', pane: PANE, ...over })

export interface QuestionInput {
  question: string
  header?: string
  options: { label: string; description?: string; preview?: string }[]
  multiSelect?: boolean
}

export const single: QuestionInput = {
  question: 'Which option do you pick: A or B?',
  header: 'Pick one',
  options: [
    { label: 'A', description: 'Option A' },
    { label: 'B', description: 'Option B' },
  ],
  multiSelect: false,
}

export const multi: QuestionInput = { question: 'Which?', options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }], multiSelect: true }

export function askHook(
  r: InteractRig,
  tag: string,
  questions: QuestionInput[],
  over: { machine?: string; session?: SessionInfo; extra?: Record<string, unknown> } = {},
) {
  return r.hook(
    over.machine ?? 'mac',
    tag,
    'PreToolUse',
    { tool_name: 'AskUserQuestion', tool_input: { questions }, ...over.extra },
    over.session ?? awaiting(tag),
  )
}

export const permissionRequest = (id = 'r1', over: Partial<PermissionRequest> = {}): PermissionRequest => ({
  type: 'permission_request',
  request_id: id,
  tool_name: 'Bash',
  description: 'run',
  input_preview: 'ls',
  ...over,
})

const messagesOf = (r: InputRig, ref: string): Promise<Message[]> => (ref.includes('@') ? r.all(ref) : r.store.messages.page(ref, { limit: 200 }))

export const blocksOfType = async <T extends Block['type']>(r: InputRig, key: string, type: T): Promise<Extract<Block, { type: T }>[]> =>
  (await messagesOf(r, key)).flatMap((m) => m.blocks).filter((b): b is Extract<Block, { type: T }> => b.type === type)

export const noticeCodes = async (r: InputRig, key: string): Promise<string[]> => (await blocksOfType(r, key, 'notice')).map((b) => b.code)

export const messagesWith = async (r: InputRig, key: string, type: Block['type']): Promise<Message[]> =>
  (await messagesOf(r, key)).filter((m) => m.blocks.some((b) => b.type === type))

export async function permissionBlock(r: InputRig, key: string, index = 0) {
  const block = (await blocksOfType(r, key, 'permission'))[index]
  if (block === undefined) throw new Error('no permission block')
  return block
}

export async function questionBlocks(r: InputRig, key: string) {
  return blocksOfType(r, key, 'question')
}

export async function firstAskId(r: InputRig, key: string): Promise<string> {
  const block = (await questionBlocks(r, key))[0]
  if (block === undefined) throw new Error('no question block')
  return block.askId
}

export async function started(
  env: StoreEnv,
  session: SessionInfo = snap('t1', { sessionId: SID_A, pane: PANE }),
  handlers: CommandHandlers = {},
): Promise<InteractRig> {
  const r = await interactRig(env)
  await r.start('mac', [session], handlers)
  return r
}

export async function settle(r: InputRig): Promise<void> {
  await r.flow.settled()
}

export async function dropped(r: InputRig, machineId = 'mac'): Promise<void> {
  r.agents[machineId]?.side.close()
  await until(() => !r.links.isOnline(machineId))
  await r.flow.settled()
}
