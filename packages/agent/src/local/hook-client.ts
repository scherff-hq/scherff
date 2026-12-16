import { hookEventSchema, type HookEvent } from '@scherff/protocol'
import { scherffHome } from '../config/home'
import { HOOK_ASK_TIMEOUT_MS, HOOK_TIMEOUT_MS } from './hook-timeouts'
import { HOOK_TOKEN_HEADER, localEndpoint, type LocalEndpoint } from './endpoint'

export function buildHookRequest(stdin: string, env: Record<string, string | undefined>, pid?: number): HookEvent | null {
  const tag = env.SCHERFF_TAG
  if (!tag) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(stdin)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const event = hookEventSchema.safeParse({ ...parsed, tag, ...(pid === undefined ? {} : { pid }) })
  return event.success ? event.data : null
}

export function hookTimeout(ev: HookEvent): number {
  return ev.hook_event_name === 'PreToolUse' && ev.tool_name === 'AskUserQuestion' ? HOOK_ASK_TIMEOUT_MS : HOOK_TIMEOUT_MS
}

export interface RunHookOptions {
  env?: Record<string, string | undefined>
  pid?: number
  endpoint?: LocalEndpoint
  token?: string
}

export async function runHook(stdin: string, options: RunHookOptions = {}): Promise<string> {
  const env = options.env ?? process.env
  const ev = buildHookRequest(stdin, env, options.pid)
  if (!ev) return ''
  const { socketPath, hookUrl } = options.endpoint ?? localEndpoint(scherffHome(env))
  const res = await fetch(hookUrl, {
    method: 'POST',
    headers: options.token === undefined ? {} : { [HOOK_TOKEN_HEADER]: options.token },
    body: JSON.stringify(ev),
    unix: socketPath,
    signal: AbortSignal.timeout(hookTimeout(ev)),
  })
  const out: unknown = await res.json()
  if (typeof out === 'object' && out !== null && !Array.isArray(out) && Object.keys(out).length > 0) return JSON.stringify(out)
  return ''
}
