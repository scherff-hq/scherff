import { fileRefSchema } from '@scherff/sdk'
import type { Block, FileRef, PluginRefusal, PluginSessionRequest, PluginSessionStarted } from '@scherff/sdk'
import { z } from 'zod'
import type { EventBus } from '../bus/event-bus'
import type { Records } from '../bus/records'
import { inboundFileLine, putFile } from '../input/files-in'
import { inSerial, OK, refuse, sendInbound } from '../input/common'
import type { ActionHandler, InputDeps } from '../input/common'
import type { HubSession, SessionDirectory } from '../sessions/directory'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'

export interface SessionStarterOptions {
  store: Store
  records: Records
  directory: SessionDirectory
  bus: EventBus
  clock: Clock
  input: InputDeps
  launch: ActionHandler<'session.start'>
  timeoutMs: number
}

const requestSchema = z.object({
  machineId: z.string().min(1),
  cwd: z.string().min(1),
  name: z.string(),
  prompt: z.string().min(1),
  files: z.array(fileRefSchema),
})

export interface StartRequest extends PluginSessionRequest {
  origin: string
  provider?: string
  accountId?: string
  remember?: false
}

export type SessionStart = (request: StartRequest) => Promise<PluginSessionStarted>

interface Loaded {
  ref: FileRef
  bytes: Uint8Array
}

function invalid(field: string): PluginRefusal {
  return refuse('invalid_command', { field })
}

async function load(store: Store, files: FileRef[]): Promise<Loaded[] | undefined> {
  const loaded: Loaded[] = []
  for (const ref of files) {
    const content = await store.files.read(ref.fileId)
    if (content === undefined) return undefined
    loaded.push({ ref, bytes: content.bytes })
  }
  return loaded
}

interface Waiter {
  session: Promise<HubSession | undefined>
  cancel(): void
}

async function waitForSession(options: SessionStarterOptions, machineId: string, cwd: string): Promise<Waiter> {
  const { directory, bus, clock, store } = options
  const known = new Set(directory.sessionsOf(machineId).map((s) => s.key))
  const since = await store.events.last()
  let finish: (s: HubSession | undefined) => void = () => undefined
  const session = new Promise<HubSession | undefined>((resolve) => {
    finish = resolve
  })
  const check = async (): Promise<void> => {
    await directory.settled()
    const found = directory.sessionsOf(machineId).find((s) => !known.has(s.key) && s.cwd === cwd && s.connected && s.conversationId !== undefined)
    if (found !== undefined) finish(found)
  }
  const stop = bus.subscribe(since, async (event) => {
    if (event.type === 'conversation.opened' || event.type === 'conversation.updated') await check()
  })
  const timer = clock.setTimeout(() => {
    finish(undefined)
  }, options.timeoutMs)
  const cancel = (): void => {
    stop()
    clock.clearTimeout(timer)
  }
  void session.then(() => {
    cancel()
  })
  return {
    session,
    cancel: () => {
      finish(undefined)
    },
  }
}

async function deliver(options: SessionStarterOptions, s: HubSession, request: StartRequest, loaded: Loaded[]): Promise<PluginSessionStarted> {
  const { input, records } = options
  const conversationId = s.conversationId
  if (conversationId === undefined) return refuse('session_not_started')
  const result = await inSerial(input, s.key, async () => {
    const lines: string[] = []
    for (const { ref, bytes } of loaded) {
      const path = await putFile(input, s, ref.name, bytes)
      if (typeof path !== 'string') return path
      lines.push(inboundFileLine(path, ref.mime.startsWith('image/'), undefined))
    }
    const blocks: Block[] = [{ type: 'markdown', text: request.prompt }, ...loaded.map(({ ref }): Block => ({ type: 'file', ...ref }))]
    await records.createMessage({ conversationId, author: { kind: 'user' }, origin: request.origin, blocks })
    return (await sendInbound(input, s, [request.prompt, ...lines].join('\n'))) ?? OK
  })
  return result.ok ? { ok: true, conversationId } : result
}

export function createStarter(options: SessionStarterOptions): SessionStart {
  return async (request) => {
    const parsed = requestSchema.safeParse(request)
    if (!parsed.success) return invalid(String(parsed.error.issues[0]?.path[0] ?? 'request'))
    const loaded = await load(options.store, request.files)
    if (loaded === undefined) return invalid('files')
    const { machineId, cwd, name, provider, accountId, remember } = request
    const waiter = await waitForSession(options, machineId, cwd)
    const launched = await options.launch({
      type: 'session.start',
      machineId,
      cwd,
      ...(name === '' ? {} : { name }),
      ...(provider === undefined ? {} : { provider }),
      ...(accountId === undefined ? {} : { accountId }),
      ...(remember === undefined ? {} : { remember }),
    })
    if (!launched.ok) {
      waiter.cancel()
      return launched
    }
    const s = await waiter.session
    return s === undefined ? refuse('session_not_started') : deliver(options, s, request, loaded)
  }
}

export function createSessionStarter(start: SessionStart): (plugin: string, request: PluginSessionRequest) => Promise<PluginSessionStarted> {
  return async (plugin, request) => {
    const started = await start({ ...request, origin: `plugin:${plugin}` })
    return !started.ok && started.code === 'session_not_started' ? refuse('not_ready') : started
  }
}
