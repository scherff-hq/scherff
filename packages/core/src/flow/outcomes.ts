import type { HookEvent } from '@scherff/protocol'
import type { Block } from '@scherff/sdk'
import type { HubSession } from '../sessions/directory'
import { post } from './context'
import type { FlowDeps } from './context'

const ERROR_CLIP = 200
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s)\]"'>]+/gi
const KEY = /\b(?:sk-|AIza)[\w-]+|\bBearer\s+\S+/gi
const QUIET_STOPS: ReadonlySet<string> = new Set(['end_turn', 'cancelled'])

function scrub(text: string): string {
  return text.replace(ADDRESS, '[address]').replace(KEY, '[key]')
}

function clip(text: string): string {
  const chars = Array.from(text)
  return chars.length <= ERROR_CLIP ? text : `${chars.slice(0, ERROR_CLIP - 1).join('')}…`
}

async function names(deps: FlowDeps, s: HubSession): Promise<{ provider: string; machine: string }> {
  const machine = (await deps.machines()).find((m) => m.id === s.machineId)?.name ?? s.machineId
  return { provider: deps.directory.providers.providerLabel(s.machineId, s.provider), machine }
}

function endBlock(hook: HookEvent, who: { provider: string; machine: string }): Block | undefined {
  if (hook.reason === 'resume_failed') return { type: 'notice', code: 'resume_failed', params: who }
  if (hook.reason !== 'provider_exited') return undefined
  const code = typeof hook.exit_code === 'number' ? hook.exit_code : -1
  const error = typeof hook.error === 'string' ? clip(hook.error.trim()) : ''
  if (error === '') return { type: 'notice', code: 'provider_exited', params: { ...who, code } }
  return { type: 'notice', code: 'provider_exited_detail', params: { ...who, code, error } }
}

export async function postSessionEnd(deps: FlowDeps, s: HubSession, hook: HookEvent): Promise<void> {
  const block = endBlock(hook, await names(deps, s))
  if (block === undefined) return
  await post(deps, s, { author: { kind: 'system' }, blocks: [block], notify: true })
}

export async function postStopReason(deps: FlowDeps, s: HubSession, hook: HookEvent): Promise<void> {
  const reason = hook.stop_reason
  if (typeof reason !== 'string' || reason === '' || QUIET_STOPS.has(reason)) return
  const { provider } = await names(deps, s)
  const error = typeof hook.error === 'string' ? clip(scrub(hook.error.trim())) : ''
  const block: Block = { type: 'notice', code: 'turn_stopped', params: { provider, reason: error === '' ? reason : `${reason}: ${error}` } }
  await post(deps, s, { author: { kind: 'system' }, blocks: [block] })
}
