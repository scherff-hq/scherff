import { mirrorLevelSchema, ulidSchema } from '@scherff/sdk'
import { perform, toastFor, toastOf } from '../inbound/env'
import type { InboundEnv } from '../inbound/env'

function stale(env: InboundEnv): string {
  return toastOf(env, { ok: false, code: 'action_stale' })
}

async function shortKey(env: InboundEnv, key: string): Promise<string | undefined> {
  const action = await env.control.resolve(key)
  if (action === undefined) return stale(env)
  return toastFor(env, await perform(env, action))
}

async function mirror(env: InboundEnv, value: string): Promise<string | undefined> {
  const level = mirrorLevelSchema.safeParse(value)
  if (!level.success) return undefined
  return toastFor(env, await perform(env, { type: 'settings.mirror', level: level.data }))
}

async function sync(env: InboundEnv, value: string): Promise<string | undefined> {
  if (value !== 'on' && value !== 'off') return undefined
  return toastFor(env, await perform(env, { type: 'settings.sync', on: value === 'on' }))
}

async function ping(env: InboundEnv, value: string): Promise<string | undefined> {
  const id = ulidSchema.safeParse(value)
  if (!id.success) return undefined
  return (await env.control.ping(id.data)) ? undefined : stale(env)
}

export function controlTap(env: InboundEnv, prefix: string, value: string): Promise<string | undefined> {
  if (prefix === 'd') return shortKey(env, value)
  if (prefix === 'l') return mirror(env, value)
  if (prefix === 'y') return sync(env, value)
  return ping(env, value)
}
