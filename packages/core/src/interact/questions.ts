import type { HookEvent } from '@scherff/protocol'
import { asksForComputerUse, isSubagentEvent } from '@scherff/protocol'
import type { ActionButton, IntentResult, NoticeCode } from '@scherff/sdk'
import { OK, refuse } from '../input/common'
import { hubKey } from '../sessions/directory'
import type { BackState } from '../sessions/presence'
import type { HubSession } from '../sessions/directory'
import { newUlid } from '../util/ulid'
import { multiAnswer, parseQuestions, questionBlock } from './ask-input'
import type { ParsedAsk } from './ask-input'
import { inSerial, isLoud, noticeIn, sessionMessage } from './common'
import type { InteractDeps } from './common'
import type { AskEntry, AskPick, InteractionStore } from './interaction-store'

export const COMPUTER_USE_NOTICE_DELAY_MS = 3000

const CLOSING_HOOKS: ReadonlySet<string> = new Set(['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'StopFailure'])

const RESULT_NOTES: Record<string, NoticeCode> = {
  sent: 'answered_remotely',
  typing: 'ask_typing',
  closed: 'answered_in_terminal',
  stuck: 'ask_not_delivered',
  missing: 'ask_missing',
  moved: 'ask_moved',
  'no-pane': 'ask_no_pane',
}

const SCREEN_RESULTS: ReadonlySet<string> = new Set(['stuck', 'missing', 'moved'])

const isAsk = (hook: HookEvent): boolean => hook.hook_event_name === 'PreToolUse' && hook.tool_name === 'AskUserQuestion'

const isOfflineError = (e: unknown): boolean => e instanceof Error && e.message.endsWith('offline')

export class Questions {
  private readonly pendingNotices = new Map<string, { handle: unknown; toolUseId: unknown }>()

  constructor(
    private readonly deps: InteractDeps,
    private readonly interactions: InteractionStore,
  ) {}

  async onAskHook(s: HubSession, hook: HookEvent): Promise<Record<string, unknown> | undefined> {
    if (isSubagentEvent(hook)) return undefined
    if (this.settlesNotice(s.key, hook)) this.cancelNotice(s.key)
    if (asksForComputerUse(hook)) this.scheduleNotice(s, hook.tool_use_id)
    if (!isAsk(hook)) {
      if (CLOSING_HOOKS.has(hook.hook_event_name) && this.interactions.has(s.key)) await this.deps.serial(s.key, () => this.closeAll(s, 'answered_in_terminal'))
      return undefined
    }
    const parsed = parseQuestions(hook.tool_input)
    if (parsed !== undefined) void this.deps.serial(s.key, () => this.open(s, parsed))
    return {}
  }

  private settlesNotice(key: string, hook: HookEvent): boolean {
    if (hook.hook_event_name === 'Stop' || hook.hook_event_name === 'StopFailure') return true
    return hook.hook_event_name === 'PostToolUse' && hook.tool_name === 'Skill' && hook.tool_use_id === this.pendingNotices.get(key)?.toolUseId
  }

  private cancelNotice(key: string): void {
    const pending = this.pendingNotices.get(key)
    if (pending === undefined) return
    this.deps.clock.clearTimeout(pending.handle)
    this.pendingNotices.delete(key)
  }

  private scheduleNotice(s: HubSession, toolUseId: unknown): void {
    this.cancelNotice(s.key)
    const handle = this.deps.clock.setTimeout(() => {
      this.pendingNotices.delete(s.key)
      void this.deps.serial(s.key, () => this.needsTerminal(s))
    }, COMPUTER_USE_NOTICE_DELAY_MS)
    this.pendingNotices.set(s.key, { handle, toolUseId })
  }

  private async needsTerminal(s: HubSession): Promise<void> {
    const live = this.deps.directory.get(s.key)
    if (s.conversationId === undefined || live?.connected !== true || live.status === 'ended' || this.deps.directory.isStale(s)) return
    await noticeIn(this.deps, s.conversationId, 'needs_terminal', [], await isLoud(this.deps))
  }

  pick(askId: string, index: number, option: number): Promise<IntentResult> {
    return this.within(askId, async (a) => {
      const q = a.data.questions[index]
      if (!this.answerable(a, index) || q?.multiSelect === true || q?.options[option] === undefined) return refuse('action_stale')
      await this.answer(a, index, q.options[option].label, { option }, [option])
      return OK
    })
  }

  toggle(askId: string, index: number, option: number): Promise<IntentResult> {
    return this.within(askId, async (a) => {
      const q = a.data.questions[index]
      const item = a.data.items[index]
      if (!this.answerable(a, index) || q?.multiSelect !== true || q.options[option] === undefined || item === undefined) return refuse('action_stale')
      item.selected = item.selected.includes(option) ? item.selected.filter((o) => o !== option) : [...item.selected, option].sort((x, y) => x - y)
      await this.interactions.saveAsk(a)
      await this.paint(a, index)
      return OK
    })
  }

  submit(askId: string, index: number): Promise<IntentResult> {
    return this.within(askId, async (a) => {
      const q = a.data.questions[index]
      const selected = a.data.items[index]?.selected ?? []
      if (!this.answerable(a, index) || q?.multiSelect !== true || selected.length === 0) return refuse('action_stale')
      await this.answer(a, index, multiAnswer(q, selected), { options: [...selected] }, selected)
      return OK
    })
  }

  async text(s: HubSession, text: string, messageId: string): Promise<IntentResult | undefined> {
    const a = (await this.interactions.asksOf(s.machineId, s.tag)).at(-1)
    const index = a?.data.items.findIndex((i) => i.answer === undefined) ?? -1
    if (a === undefined || index < 0) return undefined
    if (a.data.questions[index]?.preview === true) return refuse('pick_option')
    await this.answer(a, index, text, { text }, [], messageId)
    return OK
  }

  async onMachineOffline(s: HubSession): Promise<void> {
    await this.deps.serial(s.key, async () => {
      for (const a of await this.interactions.asksOf(s.machineId, s.tag)) {
        if (a.state !== 'open') continue
        await this.interactions.saveAsk({ ...a, state: 'suspended' })
        await noticeIn(this.deps, a.conversationId, 'ask_offline')
      }
    })
  }

  async onEnded(s: HubSession): Promise<void> {
    await this.deps.serial(s.key, async () => {
      for (const a of await this.interactions.asksOf(s.machineId, s.tag)) if (a.state === 'open') await this.closeAsk(a, 'session_ended')
    })
  }

  async onMachineBack(s: HubSession, state: BackState): Promise<void> {
    await this.deps.serial(s.key, async () => {
      for (const a of await this.interactions.asksOf(s.machineId, s.tag)) {
        if (state === 'ended') await this.closeAsk(a, 'session_ended')
        else if (a.state !== 'open') await this.resume(a)
      }
    })
  }

  private async resume(a: AskEntry): Promise<void> {
    const wasDeferred = a.state === 'deferred'
    const open: AskEntry = { ...a, state: 'open' }
    await this.interactions.saveAsk(open)
    if (wasDeferred) await this.type(open)
  }

  private answerable(a: AskEntry, index: number): boolean {
    const item = a.data.items[index]
    return item !== undefined && item.answer === undefined && item.messageId !== undefined && a.state !== 'deferred'
  }

  private async within(askId: string, fn: (a: AskEntry) => Promise<IntentResult>): Promise<IntentResult> {
    const found = await this.interactions.ask(askId)
    if (found === undefined) return refuse('action_stale')
    return inSerial(this.deps, hubKey(found.machineId, found.tag), async () => {
      const a = await this.interactions.ask(askId)
      return a === undefined ? refuse('action_stale') : fn(a)
    })
  }

  private async open(s: HubSession, parsed: ParsedAsk): Promise<void> {
    const { conversationId } = s
    if (conversationId === undefined || this.deps.directory.isStale(s)) return
    await this.closeAll(s, 'answered_in_terminal')
    const notify = await isLoud(this.deps)
    if (s.pane === undefined) {
      for (const [index, q] of parsed.questions.entries()) {
        const block = questionBlock(newUlid(this.deps.clock.now()), index, q, parsed.previews[index] ?? '', [], undefined)
        await sessionMessage(this.deps, conversationId, [block, { type: 'notice', code: 'ask_no_pane' }], [], notify)
      }
      return
    }
    const entry: AskEntry = {
      id: newUlid(this.deps.clock.now()),
      machineId: s.machineId,
      tag: s.tag,
      conversationId,
      state: 'open',
      createdAt: this.deps.clock.now(),
      data: { ...parsed, items: parsed.questions.map(() => ({ selected: [] })) },
    }
    await this.interactions.addAsk(entry)
    for (const [index, item] of entry.data.items.entries()) {
      item.messageId = await sessionMessage(this.deps, conversationId, [this.block(entry, index)], this.buttons(entry, index), notify)
      await this.interactions.saveAsk(entry)
    }
  }

  private block(a: AskEntry, index: number) {
    const q = a.data.questions[index]
    const item = a.data.items[index]
    if (q === undefined || item === undefined) throw new Error('question index out of range')
    return questionBlock(a.id, index, q, a.data.previews[index] ?? '', item.selected, item.answer)
  }

  private buttons(a: AskEntry, index: number): ActionButton[][] {
    const q = a.data.questions[index]
    if (q === undefined) return []
    const { records } = this.deps
    const multi = q.multiSelect === true
    const rows = q.options.map((o, option) => [
      records.button(multi ? { type: 'question.toggle', askId: a.id, index, option } : { type: 'question.pick', askId: a.id, index, option }, {
        text: o.label,
      }),
    ])
    if (multi) rows.push([records.button({ type: 'question.submit', askId: a.id, index }, { code: 'button_submit' })])
    return rows
  }

  private async paint(a: AskEntry, index: number, withActions = false): Promise<void> {
    const messageId = a.data.items[index]?.messageId
    if (messageId === undefined) return
    await this.deps.records.updateMessage(messageId, { blocks: [this.block(a, index)], ...(withActions ? { actions: [] } : {}) })
  }

  private async answer(a: AskEntry, index: number, value: string, pick: AskPick, selected: number[], messageId?: string): Promise<void> {
    const item = a.data.items[index]
    if (item === undefined) return
    if (messageId !== undefined) item.answerMessageId = messageId
    item.answer = value
    item.pick = pick
    item.selected = selected
    await this.interactions.saveAsk(a)
    await this.paint(a, index, true)
    if (a.data.items.every((i) => i.pick !== undefined)) await this.type(a)
  }

  private async defer(a: AskEntry): Promise<void> {
    await this.interactions.saveAsk({ ...a, state: 'deferred' })
    await noticeIn(this.deps, a.conversationId, 'ask_queued')
  }

  private async type(a: AskEntry): Promise<void> {
    if (a.state !== 'open' || !this.deps.isOnline(a.machineId)) return this.defer(a)
    const picks = a.data.items.flatMap((i) => (i.pick === undefined ? [] : [i.pick]))
    let result = 'not-delivered'
    try {
      const reply = await this.deps.command(a.machineId, 'answerQuestion', { tag: a.tag, questions: a.data.questions, picks })
      result = reply.result
    } catch (e) {
      if (isOfflineError(e)) return this.defer(a)
      this.deps.log('interact')(e)
    }
    await this.interactions.remove(a)
    const key = hubKey(a.machineId, a.tag)
    if (result === 'sent') {
      this.deps.directory.markBusy(key)
      for (const item of a.data.items) {
        if (item.answerMessageId !== undefined) await this.deps.records.updateMessage(item.answerMessageId, { delivery: 'read' })
      }
    }
    await noticeIn(this.deps, a.conversationId, RESULT_NOTES[result] ?? 'ask_not_delivered')
    if (SCREEN_RESULTS.has(result)) await this.showScreen(a)
  }

  private async showScreen(a: AskEntry): Promise<void> {
    if (this.deps.directory.get(hubKey(a.machineId, a.tag))?.connected !== true) return
    try {
      const reply = await this.deps.command(a.machineId, 'terminal', { tag: a.tag, screen: true })
      if ('noPane' in reply) return
      const blocks =
        reply.screen === undefined || reply.screen.trim() === ''
          ? [{ type: 'notice' as const, code: 'terminal_empty' as const }]
          : [{ type: 'screen' as const, text: reply.screen }]
      await this.deps.records.createMessage({ conversationId: a.conversationId, author: { kind: 'system' }, blocks, notify: false })
    } catch (e) {
      this.deps.log('interact')(e)
    }
  }

  async closeById(id: string, note: NoticeCode): Promise<void> {
    const a = await this.interactions.ask(id)
    if (a !== undefined) await this.closeAsk(a, note)
  }

  async closeAll(s: HubSession, note: NoticeCode): Promise<void> {
    for (const a of await this.interactions.asksOf(s.machineId, s.tag)) await this.closeAsk(a, note)
  }

  private async closeAsk(a: AskEntry, note: NoticeCode): Promise<void> {
    await this.interactions.remove(a)
    let posted = false
    for (const item of a.data.items) {
      if (item.messageId === undefined) continue
      posted = true
      if (item.answer === undefined) await this.deps.records.updateMessage(item.messageId, { actions: [] })
    }
    if (posted) await noticeIn(this.deps, a.conversationId, note)
  }
}
