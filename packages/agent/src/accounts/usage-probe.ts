import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { USAGE_LABEL_MAX, USAGE_LIMITS_MAX, USAGE_ID_MAX, USAGE_PLAN_MAX, type Usage, type UsageLimit } from '@scherff/protocol'
import { accountEnv, withEnv, type Account } from './accounts'

export type { Usage, UsageLimit } from '@scherff/protocol'

export type UsageWindow = NonNullable<Usage['fiveHour']>

export const PROBE_TIMEOUT_MS = 20_000
export const PROBE_EXIT_GRACE_MS = 5_000
export const USAGE_REQUEST_ID = 'scherff-usage'
export const USAGE_FLAGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence']

export type ProbeRun = (
  argv: string[],
  env: Record<string, string | undefined>,
  cwd: string,
  input: string,
  timeoutMs: number,
  match: (msg: unknown) => boolean,
) => Promise<unknown>

export function usageRequest(): string {
  return JSON.stringify({ type: 'control_request', request_id: USAGE_REQUEST_ID, request: { subtype: 'get_usage', skip_behaviors: true } }) + '\n'
}

export function usageArgv(bin: string): string[] {
  return ['env', '-u', 'SCHERFF_TAG', bin, ...USAGE_FLAGS]
}

export function usageEnv(account: Account, base: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  return withEnv(base, { ...accountEnv(account), SCHERFF_TAG: undefined })
}

function isUsageResponse(msg: unknown): boolean {
  const m = msg as { type?: unknown; response?: { request_id?: unknown } } | null
  return typeof m === 'object' && m !== null && m.type === 'control_response' && m.response?.request_id === USAGE_REQUEST_ID
}

function parseWindow(raw: unknown): UsageWindow | undefined {
  const w = raw as { utilization?: unknown; resets_at?: unknown } | null
  if (!w || typeof w.utilization !== 'number' || !Number.isFinite(w.utilization)) return undefined
  const window: UsageWindow = { utilization: w.utilization }
  if (typeof w.resets_at === 'string' && !Number.isNaN(Date.parse(w.resets_at))) window.resetsAt = w.resets_at
  return window
}

interface RawLimit {
  kind?: unknown
  group?: unknown
  percent?: unknown
  resets_at?: unknown
  scope?: { model?: { display_name?: unknown } | null } | null
}

interface RawModelScoped {
  display_name?: unknown
  utilization?: unknown
  resets_at?: unknown
}

interface UsagePayload {
  rate_limits_available?: unknown
  subscription_type?: unknown
  rate_limits?: { five_hour?: unknown; seven_day?: unknown; limits?: unknown; model_scoped?: unknown }
}

const GROUP_WINDOWS: Record<string, UsageLimit['window']> = {
  weekly: 'weekly',
  session: 'session',
  five_hour: 'session',
  daily: 'daily',
  monthly: 'monthly',
}

function limitWindow(group: unknown): UsageLimit['window'] {
  return (typeof group === 'string' ? GROUP_WINDOWS[group] : undefined) ?? 'other'
}

function resetOf(raw: unknown): { resetsAt?: string } {
  return typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? { resetsAt: raw } : {}
}

function scopedName(raw: RawLimit): string | undefined {
  const name = raw.scope?.model?.display_name
  return typeof name === 'string' && name !== '' ? name.slice(0, USAGE_LABEL_MAX) : undefined
}

function parseLimit(raw: RawLimit, general: { session: boolean; weekly: boolean }): UsageLimit | undefined {
  if (typeof raw.percent !== 'number' || !Number.isFinite(raw.percent)) return undefined
  const window = limitWindow(raw.group)
  const name = scopedName(raw)
  if (name !== undefined) {
    return { id: `${String(raw.kind)}:${name}`.slice(0, USAGE_ID_MAX), label: name, window, utilization: raw.percent, ...resetOf(raw.resets_at), scoped: true }
  }
  if ((window === 'session' && general.session) || (window === 'weekly' && general.weekly)) return undefined
  return { id: String(raw.kind).slice(0, USAGE_ID_MAX), window, utilization: raw.percent, ...resetOf(raw.resets_at) }
}

function parseModelScoped(raw: RawModelScoped): UsageLimit | undefined {
  if (typeof raw.display_name !== 'string' || raw.display_name === '') return undefined
  if (typeof raw.utilization !== 'number' || !Number.isFinite(raw.utilization)) return undefined
  const name = raw.display_name.slice(0, USAGE_LABEL_MAX)
  return { id: `model:${name}`.slice(0, USAGE_ID_MAX), label: name, window: 'weekly', utilization: raw.utilization, ...resetOf(raw.resets_at), scoped: true }
}

function parseLimits(rates: NonNullable<UsagePayload['rate_limits']>, general: { session: boolean; weekly: boolean }): UsageLimit[] {
  const parsed = Array.isArray(rates.limits)
    ? (rates.limits as RawLimit[]).map((raw) => parseLimit(raw, general))
    : Array.isArray(rates.model_scoped)
      ? (rates.model_scoped as RawModelScoped[]).map(parseModelScoped)
      : []
  return parsed.filter((l): l is UsageLimit => l !== undefined).slice(0, USAGE_LIMITS_MAX)
}

function withPlan(usage: Usage, plan: unknown): Usage {
  return typeof plan === 'string' && plan !== '' ? { ...usage, plan: plan.slice(0, USAGE_PLAN_MAX) } : usage
}

export function parseUsage(msg: unknown): Usage | undefined {
  if (!isUsageResponse(msg)) return undefined
  const reply = (msg as { response: { subtype?: unknown; response?: unknown } }).response
  const payload = reply.response as UsagePayload | null
  if (reply.subtype !== 'success' || payload?.rate_limits_available !== true) return undefined
  const usage: Usage = {}
  const fiveHour = parseWindow(payload.rate_limits?.five_hour)
  const sevenDay = parseWindow(payload.rate_limits?.seven_day)
  if (fiveHour) usage.fiveHour = fiveHour
  if (sevenDay) usage.sevenDay = sevenDay
  const limits = payload.rate_limits ? parseLimits(payload.rate_limits, { session: fiveHour !== undefined, weekly: sevenDay !== undefined }) : []
  if (limits.length > 0) usage.limits = limits
  if (!usage.fiveHour && !usage.sevenDay && !usage.limits) return undefined
  return withPlan(usage, payload.subscription_type)
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

async function readUntil(stream: AsyncIterable<Uint8Array>, match: (msg: unknown) => boolean): Promise<unknown> {
  const decoder = new TextDecoder()
  let buf = ''
  for await (const chunk of stream) {
    buf += decoder.decode(chunk, { stream: true })
    let i = buf.indexOf('\n')
    while (i >= 0) {
      const msg = parseLine(buf.slice(0, i))
      buf = buf.slice(i + 1)
      if (msg !== undefined && match(msg)) return msg
      i = buf.indexOf('\n')
    }
  }
  return undefined
}

async function sendInput(stdin: Bun.FileSink, input: string): Promise<boolean> {
  try {
    await stdin.write(input)
    await stdin.flush()
    return true
  } catch {
    return false
  }
}

export const runUntil: ProbeRun = async (argv, env, cwd, input, timeoutMs, match) => {
  const clean: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) if (value !== undefined) clean[key] = value
  const proc = Bun.spawn(argv, { env: clean, cwd, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
  const probe = { timedOut: false }
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      probe.timedOut = true
      proc.kill('SIGKILL')
      resolve(undefined)
    }, timeoutMs)
  })
  try {
    await Promise.race([sendInput(proc.stdin, input), expired])
    const msg = await Promise.race([readUntil(proc.stdout, match), expired])
    if (msg !== undefined) return msg
    if (probe.timedOut) throw new Error(`usage probe timed out after ${String(timeoutMs)} ms`)
    throw new Error(`usage probe exited ${String(await proc.exited)} without a reply`)
  } finally {
    clearTimeout(timer)
    try {
      await proc.stdin.end()
    } catch {
      proc.kill('SIGKILL')
    }
    const exited = await Promise.race([proc.exited.then(() => true), Bun.sleep(PROBE_EXIT_GRACE_MS).then(() => false)])
    if (!exited) proc.kill('SIGKILL')
  }
}

export function probeCwd(home: string): string {
  const dir = join(home, 'probe-cwd')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

export async function probeUsage(
  account: Account,
  bin: string,
  cwd: string,
  run: ProbeRun = runUntil,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<Usage | undefined> {
  return parseUsage(await run(usageArgv(bin), usageEnv(account), cwd, usageRequest(), timeoutMs, isUsageResponse))
}
