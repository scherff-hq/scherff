import { basename } from 'node:path'
import { z } from 'zod'
import type { ProviderConfig } from '../config/agent-config'
import type { ProviderModel } from '@scherff/protocol'
import type { Clock } from '../util/clock'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import { readModels } from './models'
import { AcpConnection, AcpError } from './rpc'
import type { SpawnChild } from './types'

const ACP_PROTOCOL_VERSION = 1
const AUTH_REQUIRED_CODE = -32000

const initializeSchema = z.looseObject({
  agentCapabilities: z
    .looseObject({ loadSession: z.boolean().optional(), promptCapabilities: z.looseObject({ image: z.boolean().optional() }).optional() })
    .optional(),
})

const newSessionSchema = z.looseObject({
  sessionId: z.string().min(1),
  modes: z
    .looseObject({
      availableModes: z.array(z.looseObject({ id: z.string(), name: z.string().optional(), description: z.string().nullish() })),
      currentModeId: z.string(),
    })
    .nullish(),
  models: z
    .looseObject({
      currentModelId: z.string().optional(),
      availableModels: z.array(z.looseObject({ modelId: z.string(), name: z.string().nullish() })).optional(),
    })
    .nullish(),
})

export type SessionModes = NonNullable<z.infer<typeof newSessionSchema>['modes']>

export interface McpLaunch {
  command: string
  args: string[]
  env: { name: string; value: string }[]
}

export interface ProbedAgent {
  modes: SessionModes | undefined
  resume: boolean
}

export interface OpenContext {
  provider: ProviderConfig
  machine: string
  cwd: string
  version: string
  spawn: SpawnChild
  killMs: number
  drainMs: number
  maxLineLength: number
  deadlineMs: number
  clock: Clock
  log: (line: string) => void
  signal: AbortSignal
  env?: Record<string, string>
  model?: string
  resume?: { sessionId: string }
  mcp?: McpLaunch
  probe?: (result: ProbedAgent) => void
}

export interface Opened {
  conn: AcpConnection
  sessionId: string
  model: string | undefined
  picked: string | undefined
  models: ProviderModel[]
  image: boolean
}

function failure(code: 'provider_failed' | 'resume_failed', ctx: Pick<OpenContext, 'provider' | 'machine'>, detail?: string, cause?: unknown): AgentFailure {
  return new AgentFailure(code, { provider: ctx.provider.label, machine: ctx.machine }, detail, cause === undefined ? undefined : { cause })
}

function reasonOf(e: unknown): string {
  if (e instanceof AcpError && e.kind === 'provider_exited') return e.stderr.at(-1) ?? e.message
  return e instanceof Error ? e.message : String(e)
}

function resumeFailure(ctx: OpenContext, stage: string, e: unknown): AgentFailure {
  if (e instanceof AgentFailure) return e.code === 'resume_failed' ? e : failure('resume_failed', ctx, e.detail, e)
  return failure('resume_failed', ctx, `${stage}: ${reasonOf(e)}`, e)
}

const modeNotificationSchema = z.looseObject({
  update: z.looseObject({
    sessionUpdate: z.string(),
    currentModeId: z.string().optional(),
    content: z.looseObject({ text: z.string().optional() }).optional(),
  }),
})

const MODE_UPDATE_TEXT = /^\s*\[MODE_UPDATE\]\s*(\S+)/

interface ModeWatch {
  get(): string | undefined
  clear(): void
}

function watchMode(conn: AcpConnection): ModeWatch {
  let current: string | undefined
  conn.onNotification((method, params) => {
    if (method !== 'session/update') return
    const parsed = modeNotificationSchema.safeParse(params)
    if (!parsed.success) return
    const { update } = parsed.data
    if (update.sessionUpdate === 'current_mode_update') current = update.currentModeId
    const text = MODE_UPDATE_TEXT.exec(update.content?.text ?? '')?.[1]
    if (text !== undefined) current = text
  })
  return {
    get: () => current,
    clear: () => {
      current = undefined
    },
  }
}

interface Created {
  sessionId: string
  modes?: z.infer<typeof newSessionSchema>['modes']
  models?: z.infer<typeof newSessionSchema>['models']
}

async function selectMode(conn: AcpConnection, ctx: OpenContext, created: Created, seen: ModeWatch): Promise<void> {
  const want = ctx.provider.approvalMode
  const modes = created.modes ?? undefined
  if (modes === undefined ? ctx.resume === undefined : !modes.availableModes.some((m) => m.id === want))
    throw failure('provider_failed', ctx, `approval mode ${want} is not offered`)
  const current = seen.get() ?? modes?.currentModeId
  if (current === want) return
  seen.clear()
  await conn.request('session/set_mode', { sessionId: created.sessionId, modeId: want }, ctx.provider.initTimeoutMs)
  const after = seen.get() ?? want
  if (after !== want) throw failure('provider_failed', ctx, `approval mode is ${after}, not ${want}`)
}

async function initialize(conn: AcpConnection, ctx: OpenContext): Promise<{ resume: boolean; image: boolean }> {
  const { agentCapabilities } = initializeSchema.parse(
    await conn.request(
      'initialize',
      {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'scherff', title: 'Scherff', version: ctx.version },
      },
      ctx.provider.initTimeoutMs,
    ),
  )
  const resume = agentCapabilities?.loadSession === true
  if (ctx.resume !== undefined && !resume) throw failure('resume_failed', ctx, 'the agent cannot load sessions')
  return { resume, image: agentCapabilities?.promptCapabilities?.image === true }
}

async function pickModel(conn: AcpConnection, ctx: OpenContext, created: Created): Promise<string | undefined> {
  const { model } = ctx
  if (model === undefined) return undefined
  const offered = created.models?.availableModels
  if (ctx.resume !== undefined && offered?.some((m) => m.modelId === model) === false) return undefined
  try {
    await setModel(conn, created.sessionId, model, ctx.provider.initTimeoutMs)
    return model
  } catch (e) {
    if (ctx.resume === undefined || !(e instanceof AcpError) || e.kind !== 'rpc') throw e
    ctx.log(`the session opens without its model ${model}: ${e.message}`)
    return undefined
  }
}

export async function setModel(conn: AcpConnection, sessionId: string, modelId: string, timeoutMs: number): Promise<void> {
  await conn.request('session/set_model', { sessionId, modelId }, timeoutMs)
}

async function configure(
  conn: AcpConnection,
  ctx: OpenContext,
  created: Created,
  seen: ModeWatch,
  at: (stage: string) => void,
): Promise<{ picked: string | undefined; model: string | undefined }> {
  const { model, initTimeoutMs } = ctx.provider
  at('session/set_mode')
  await selectMode(conn, ctx, created, seen)
  at('session/set_model')
  const picked = await pickModel(conn, ctx, created)
  if (picked === undefined && model !== undefined) await setModel(conn, created.sessionId, model, initTimeoutMs)
  return { picked, model: picked ?? model ?? created.models?.currentModelId }
}

const loadSessionSchema = z.looseObject({ modes: newSessionSchema.shape.modes, models: newSessionSchema.shape.models })

async function startSession(conn: AcpConnection, ctx: OpenContext, seen: ModeWatch): Promise<Created> {
  const { provider, resume } = ctx
  const mcpServers = ctx.mcp === undefined ? [] : [{ name: 'scherff', ...ctx.mcp }]
  if (resume === undefined) return newSessionSchema.parse(await conn.request('session/new', { cwd: ctx.cwd, mcpServers }, provider.initTimeoutMs))
  const loaded = loadSessionSchema.parse(await conn.request('session/load', { sessionId: resume.sessionId, cwd: ctx.cwd, mcpServers }, provider.initTimeoutMs))
  seen.clear()
  return { sessionId: resume.sessionId, modes: loaded.modes, models: loaded.models }
}

export function deadlineFailure(ctx: Pick<OpenContext, 'provider' | 'machine' | 'deadlineMs'>, resuming: boolean): AgentFailure {
  const detail = `the provider did not finish opening within ${String(ctx.deadlineMs)} ms`
  return failure(resuming ? 'resume_failed' : 'provider_failed', ctx, detail)
}

function openFailure(ctx: OpenContext, stage: string, e: unknown): AgentFailure {
  if (ctx.resume !== undefined) return resumeFailure(ctx, stage, e)
  if (e instanceof AgentFailure) return e
  if (e instanceof AcpError && e.kind === 'rpc' && e.rpcCode === AUTH_REQUIRED_CODE && stage === 'session/new')
    return new AgentFailure(
      'provider_auth',
      { provider: ctx.provider.label, machine: ctx.machine, command: ctx.provider.loginCommand ?? basename(ctx.provider.cmd[0] ?? '') },
      e.message,
      {
        cause: e,
      },
    )
  return failure('provider_failed', ctx, `${stage}: ${reasonOf(e)}`, e)
}

function spawnEnv(base: Record<string, string> | undefined, account: Record<string, string> | undefined): Record<string, string> | undefined {
  if (account === undefined || Object.keys(account).length === 0) return base
  return { ...base, ...account }
}

export async function openAcp(ctx: OpenContext): Promise<Opened> {
  const { provider, signal } = ctx
  const stopped = (): boolean => signal.aborted
  if (stopped()) throw failure('provider_failed', ctx, 'the agent is stopping')
  const env = spawnEnv(provider.env, ctx.env)
  const child = ctx.spawn(provider.cmd, { cwd: ctx.cwd, ...(env === undefined ? {} : { env }) })
  const conn = new AcpConnection(child, { killMs: ctx.killMs, drainMs: ctx.drainMs, maxLineLength: ctx.maxLineLength, log: ctx.log, clock: ctx.clock })
  const abort = (): void => {
    conn.close().catch((e: unknown) => {
      ctx.log(errorText(e))
    })
  }
  signal.addEventListener('abort', abort, { once: true })
  const timing = { expired: false }
  const deadline = ctx.clock.setTimeout(() => {
    timing.expired = true
    abort()
  }, ctx.deadlineMs)
  let stage = 'initialize'
  try {
    const seen = watchMode(conn)
    const { resume, image } = await initialize(conn, ctx)
    stage = ctx.resume === undefined ? 'session/new' : 'session/load'
    const created = await startSession(conn, ctx, seen)
    ctx.probe?.({ modes: created.modes ?? undefined, resume })
    const chosen =
      ctx.probe === undefined
        ? await configure(conn, ctx, created, seen, (next) => {
            stage = next
          })
        : { picked: undefined, model: undefined }
    if (stopped()) throw failure('provider_failed', ctx, 'the agent is stopping')
    return {
      conn,
      sessionId: created.sessionId,
      ...chosen,
      models: readModels((created.models?.availableModels ?? []).map((m) => ({ id: m.modelId, label: m.name ?? '' }))),
      image,
    }
  } catch (e) {
    await conn.close()
    if (timing.expired) throw deadlineFailure(ctx, ctx.resume !== undefined)
    throw openFailure(ctx, stage, e)
  } finally {
    ctx.clock.clearTimeout(deadline)
    signal.removeEventListener('abort', abort)
  }
}
