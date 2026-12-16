import type { Block, Conversation, IntentResult, Locale, NoticeCode, Ulid } from '@scherff/sdk'
import { t } from '@scherff/sdk'
import type { Records } from '../bus/records'
import { noticeBlock } from '../control/chat'
import { OK, refuse } from '../input/common'
import type { Refusal } from '../input/common'
import type { InputExtension } from '../input/user-input'
import type { Store } from '../store/store'
import { isAlarmCommand, parseAlarmCommand } from './command'
import type { AlarmCommand, AlarmRef } from './command'
import type { AlarmService } from './service'
import type { AlarmCaller, AlarmCreate } from './service'
import type { Alarm } from '../store/alarms'

export interface AlarmChatDeps {
  service: AlarmService
  records: Records
  store: Store
  locale: Locale
}

const ALARM_ORIGIN = 'alarm:'

const COLUMNS: NoticeCode[] = ['alarm_col_number', 'alarm_col_title', 'alarm_col_recurrence', 'alarm_col_next', 'alarm_col_state']

const STATES = {
  active: 'alarm_state_active',
  paused: 'alarm_state_paused',
  done: 'alarm_state_done',
  cancelled: 'alarm_state_cancelled',
} as const

function stateText(locale: Locale, alarm: Alarm): string {
  const state = t(locale, STATES[alarm.status])
  return alarm.archivedAt === undefined ? state : `${state}, ${t(locale, 'alarm_state_archived')}`
}

type Create = Extract<AlarmCommand, { kind: 'create' }>

function isRefusal(value: unknown): value is Refusal {
  return typeof value === 'object' && value !== null && 'ok' in value
}

function targetOf(conversation: Conversation, command: Create): AlarmCreate['target'] | Refusal {
  if (command.folder === undefined) {
    if (conversation.kind === 'control') return refuse('alarm_target_required')
    return command.machineId === undefined ? { kind: 'conversation', conversationId: conversation.id } : refuse('alarm_bad_command')
  }
  const machineId = command.machineId ?? conversation.machineId
  return { kind: 'new', cwd: command.folder, ...(machineId === undefined ? {} : { machineId }) }
}

class AlarmChat implements InputExtension {
  private readonly listed = new Map<Ulid, Ulid[]>()

  constructor(private readonly deps: AlarmChatDeps) {}

  async command(conversation: Conversation, text: string, _messageId: Ulid, origin: string, clientKey?: string): Promise<IntentResult | undefined> {
    if (origin.startsWith(ALARM_ORIGIN) || !isAlarmCommand(text)) return undefined
    const caller: AlarmCaller = { kind: 'user', via: origin }
    const parsed = parseAlarmCommand(text)
    const blocks = isRefusal(parsed)
      ? [noticeBlock(parsed.code, parsed.params)]
      : await this.run(conversation, caller, parsed, clientKey === undefined ? undefined : `${origin}:${conversation.id}:${clientKey}`)
    await this.deps.records.createMessage({ conversationId: conversation.id, author: { kind: 'system' }, blocks, notify: false })
    return OK
  }

  private async run(conversation: Conversation, caller: AlarmCaller, command: AlarmCommand, requestKey: string | undefined): Promise<Block[]> {
    if (command.kind === 'create') return this.create(conversation, caller, command, requestKey)
    if (command.kind === 'list') return this.list(conversation, caller)
    const target = await this.resolve(conversation, caller, command.ref)
    if (isRefusal(target)) return [noticeBlock(target.code, target.params)]
    const { service } = this.deps
    const done = await service[command.kind](caller, target.id)
    return isRefusal(done) ? [noticeBlock(done.code, done.params)] : [this.confirmation(command.kind, done)]
  }

  private async create(conversation: Conversation, caller: AlarmCaller, command: Create, requestKey: string | undefined): Promise<Block[]> {
    const target = targetOf(conversation, command)
    if ('ok' in target) return [noticeBlock(target.code, target.params)]
    const created = await this.deps.service.create(caller, {
      when: command.when,
      prompt: command.prompt,
      notify: !command.quiet,
      target,
      ...(requestKey === undefined ? {} : { requestKey }),
      ...(command.title === undefined ? {} : { title: command.title }),
    })
    if (isRefusal(created)) return [noticeBlock(created.code, created.params)]
    const summary = this.deps.service.summary(created)
    return [noticeBlock('alarm_created', { title: created.title, recurrence: summary.recurrence, next: summary.nextRunLocal ?? '' })]
  }

  private async list(conversation: Conversation, caller: AlarmCaller): Promise<Block[]> {
    const { service, locale } = this.deps
    const alarms = await service.list(caller)
    if (isRefusal(alarms)) return [noticeBlock(alarms.code, alarms.params)]
    this.listed.set(
      conversation.id,
      alarms.map((a) => a.id),
    )
    if (alarms.length === 0) return [noticeBlock('alarm_list_empty')]
    return [
      {
        type: 'table',
        header: COLUMNS.map((code) => t(locale, code)),
        rows: alarms.map((a, i) => {
          const summary = service.summary(a)
          return [String(i + 1), a.title, summary.recurrence, summary.nextRunLocal ?? '', stateText(locale, a)]
        }),
      },
    ]
  }

  private async resolve(conversation: Conversation, caller: AlarmCaller, ref: AlarmRef): Promise<Alarm | Refusal> {
    if (ref.kind === 'id') return this.deps.service.find(caller, ref.prefix)
    const id = this.listed.get(conversation.id)?.[ref.n - 1]
    const alarm = id === undefined ? undefined : await this.deps.store.alarms.get(id)
    return alarm ?? refuse('alarm_stale_number')
  }

  private confirmation(kind: 'cancel' | 'pause' | 'resume', alarm: Alarm): Block {
    if (kind === 'pause') return noticeBlock('alarm_paused', { title: alarm.title })
    if (kind === 'cancel') return noticeBlock('alarm_cancelled', { title: alarm.title })
    return noticeBlock('alarm_resumed', { title: alarm.title, next: this.deps.service.summary(alarm).nextRunLocal ?? '' })
  }
}

export function alarmCommands(deps: AlarmChatDeps): InputExtension {
  const chat = new AlarmChat(deps)
  return { command: (conversation, text, messageId, origin, clientKey) => chat.command(conversation, text, messageId, origin, clientKey) }
}
