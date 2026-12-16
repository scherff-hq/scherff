import { agentErrorCodeSchema } from '@scherff/protocol'
import type { AlarmOp, AlarmOutcome, AlarmRequest } from '@scherff/protocol'
import { t } from '@scherff/sdk'
import type { Locale } from '@scherff/sdk'
import type { Refusal } from '../input/common'
import type { Links } from '../links/links'
import { hubKey } from '../sessions/directory'
import type { SessionDirectory } from '../sessions/directory'
import type { Alarm } from '../store/alarms'
import type { AlarmCaller, AlarmCreate, AlarmService } from './service'

export interface AgentRequestsDeps {
  links: Links
  directory: SessionDirectory
  service: AlarmService
  locale: Locale
  failure(e: unknown): void
}

type Created = Extract<AlarmOp, { kind: 'create' }>

function refusal(locale: Locale, r: Refusal): AlarmOutcome {
  const detail = t(locale, r.code, r.params)
  const code = agentErrorCodeSchema.safeParse(r.code)
  if (!code.success) return { ok: false, error: { code: 'internal', detail } }
  return { ok: false, error: { code: code.data, ...(r.params === undefined ? {} : { params: r.params }), detail } }
}

function targetOf(op: Created, machineId: string): AlarmCreate['target'] {
  const target = op.target
  if (target === undefined || target.kind === 'self') return { kind: 'self' }
  return {
    kind: 'new',
    machineId: target.machineId ?? machineId,
    cwd: target.cwd,
    ...(target.provider === undefined ? {} : { provider: target.provider }),
    ...(target.accountId === undefined ? {} : { accountId: target.accountId }),
    ...(target.name === undefined ? {} : { name: target.name }),
  }
}

function createOf(op: Created, machineId: string, requestKey: string): AlarmCreate {
  return {
    requestKey,
    when: op.when,
    prompt: op.prompt,
    target: targetOf(op, machineId),
    ...(op.title === undefined ? {} : { title: op.title }),
    ...(op.notify === undefined ? {} : { notify: op.notify }),
  }
}

async function perform(deps: AgentRequestsDeps, caller: AlarmCaller, machineId: string, msg: AlarmRequest): Promise<AlarmOutcome> {
  const { service, locale } = deps
  const { op } = msg
  const done = (alarm: Alarm | Refusal): AlarmOutcome =>
    'ok' in alarm ? refusal(locale, alarm) : { ok: true, data: { kind: 'done', alarm: service.summary(alarm) } }
  if (op.kind === 'create') {
    const alarm = await service.create(caller, createOf(op, machineId, `${machineId}:${msg.requestId}`))
    return 'ok' in alarm ? refusal(locale, alarm) : { ok: true, data: { kind: 'created', alarm: service.summary(alarm) } }
  }
  if (op.kind === 'list') {
    const alarms = await service.list(caller)
    return 'ok' in alarms ? refusal(locale, alarms) : { ok: true, data: { kind: 'list', alarms: alarms.map((a) => service.summary(a)) } }
  }
  const found = await service.find(caller, op.id)
  if ('ok' in found) return refusal(locale, found)
  if (op.kind === 'cancel') return done(await service.cancel(caller, found.id))
  if (op.kind === 'pause') return done(await service.pause(caller, found.id))
  return done(await service.resume(caller, found.id))
}

async function answer(deps: AgentRequestsDeps, machineId: string, msg: AlarmRequest): Promise<AlarmOutcome> {
  const conversationId = deps.directory.get(hubKey(machineId, msg.tag))?.conversationId
  if (conversationId === undefined) return refusal(deps.locale, { ok: false, code: 'alarm_session_not_live' })
  return perform(deps, { kind: 'session', conversationId }, machineId, msg)
}

export function attachAgentRequests(deps: AgentRequestsDeps): () => void {
  return deps.links.onMessage('alarmRequest', (machineId, msg) => {
    answer(deps, machineId, msg)
      .then((outcome) => {
        deps.links.alarmReply(machineId, { requestId: msg.requestId, ...outcome })
      })
      .catch((e: unknown) => {
        deps.failure(e)
      })
  })
}
