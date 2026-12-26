import { modelIdSchema } from '@scherff/protocol'
import { fileRefSchema, ulidSchema } from '@scherff/sdk'
import type { Block, FileRef, PluginRefusal, PluginSessionRequest, PluginSessionStarted } from '@scherff/sdk'
import { z } from 'zod'
import type { EventBus } from '../bus/event-bus'
import type { Records } from '../bus/records'
import { inboundFileLine, putFile } from '../input/files-in'
import { inSerial, OK, refuse, sendInbound } from '../input/common'
import type { InputDeps } from '../input/common'
import type { BeginOptions, LaunchSession } from '../control/launch'
import { DEFAULT_PROVIDER } from '../providers'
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
  launch: LaunchSession
  timeoutMs: number
}

const requestSchema = z.object({
  machineId: z.string().min(1),
  cwd: z.string().min(1),
  name: z.string(),
  prompt: z.string().min(1),
  files: z.array(fileRefSchema),
  provider: z.string().min(1).optional(),
  accountId: z.string().min(1).optional(),
  model: modelIdSchema.optional(),
  conversationId: ulidSchema.optional(),
})

export interface StartRequest extends PluginSessionRequest {
  origin: string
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

async function waitForSession(options: SessionStarterOptions, { machineId, cwd, conversationId }: StartRequest): Promise<Waiter> {
  const { directory, bus, clock, store } = options
  const known = new Set(directory.sessionsOf(machineId).map((s) => s.key))
  const since = await store.events.last()
  let finish: (s: HubSession | undefined) => void = () => undefined
  const session = new Promise<HubSession | undefined>((resolve) => {
    finish = resolve
  })
  const check = async (): Promise<void> => {
    await directory.settled()
    const wanted = (s: HubSession): boolean =>
      conversationId === undefined ? s.cwd === cwd && s.conversationId !== undefined : s.conversationId === conversationId
    const found = directory.sessionsOf(machineId).find((s) => !known.has(s.key) && s.connected && wanted(s))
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

function startAction({ machineId, cwd, name, provider, accountId, model, remember }: StartRequest): Parameters<LaunchSession>[0] {
  return {
    type: 'session.start',
    machineId,
    cwd,
    ...(name === '' ? {} : { name }),
    ...(provider === undefined ? {} : { provider }),
    ...(accountId === undefined ? {} : { accountId }),
    ...(model === undefined ? {} : { model }),
    ...(remember === undefined ? {} : { remember }),
  }
}

async function launchAndDeliver(options: SessionStarterOptions, request: StartRequest, loaded: Loaded[]): Promise<PluginSessionStarted> {
  const { machineId, cwd, provider, conversationId } = request
  const adoption =
    conversationId === undefined ? undefined : options.directory.adoptInto({ machineId, cwd, provider: provider ?? DEFAULT_PROVIDER, conversationId })
  if (conversationId !== undefined && adoption === undefined) return invalid('conversationId')
  const waiter = await waitForSession(options, request)
  let refusal: PluginRefusal | undefined
  try {
    if (conversationId !== undefined && (await options.store.conversations.get(conversationId))?.kind !== 'plugin') return invalid('conversationId')
    const watch: BeginOptions = {
      onTag: (tag) => adoption?.tagged(tag),
      onFailed: (named) => {
        refusal = named
        if (named !== undefined || adoption !== undefined) waiter.cancel()
      },
    }
    const launched = await options.launch(startAction(request), { anyModel: true, ...watch })
    if (!launched.ok) return launched
    const s = await waiter.session
    return s === undefined ? (refusal ?? refuse('session_not_started')) : await deliver(options, s, request, loaded)
  } finally {
    waiter.cancel()
    adoption?.cancel()
  }
}

export function createStarter(options: SessionStarterOptions): SessionStart {
  const lanes = new Map<string, Promise<unknown>>()
  return async (request) => {
    const parsed = requestSchema.safeParse(request)
    if (!parsed.success) return invalid(String(parsed.error.issues[0]?.path[0] ?? 'request'))
    const loaded = await load(options.store, request.files)
    if (loaded === undefined) return invalid('files')
    const lane = JSON.stringify([request.machineId, request.cwd])
    const started = (lanes.get(lane) ?? Promise.resolve()).then(() => launchAndDeliver(options, request, loaded))
    const settled = started.catch(() => undefined)
    lanes.set(lane, settled)
    void settled.then(() => {
      if (lanes.get(lane) === settled) lanes.delete(lane)
    })
    return started
  }
}

export function createSessionStarter(start: SessionStart): (plugin: string, request: PluginSessionRequest) => Promise<PluginSessionStarted> {
  return async (plugin, request) => {
    const started = await start({ ...request, origin: `plugin:${plugin}`, remember: false })
    return !started.ok && started.code === 'session_not_started' ? refuse('not_ready') : started
  }
}
