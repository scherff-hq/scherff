import { t } from '@scherff/sdk'
import type { NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import { loadConnections } from '../connections/connection-store'
import type { StoredConnection } from '../connections/connection-store'
import { chatFailure } from './deps'
import type { ChatDeps } from './deps'
import { newUlid } from '../util/ulid'
import { fitting, newestAsk, requestMessages, turnsOf } from './history'
import type { Turn } from './history'
import { AnswerMessage, retryRow } from './message'
import type { ModelCatalog } from './models'
import type { Chat } from './state'
import { readAnswer } from './stream'
import type { Outcome } from './stream'

const DEFAULT_OUTPUT = 8192
const OUTPUT_MAX = 16_384
const OUTPUT_SHARE = 0.2

export interface AnswerRun {
  deps: ChatDeps
  catalog: ModelCatalog
  chat: Chat
  signal: AbortSignal
  stopping: () => boolean
}

interface Ask {
  turns: Turn[]
  trimmed: boolean
  upTo: Ulid
}

async function clearRetry({ deps, chat }: AnswerRun): Promise<void> {
  if (chat.state.failed === undefined) return
  await deps.records.updateMessage(chat.state.failed, { actions: [] })
  delete chat.state.failed
}

function untilAborted(work: Promise<Response>, signal: AbortSignal): Promise<Response | undefined> {
  return new Promise((resolve, reject) => {
    const abort = (): void => {
      resolve(undefined)
      work.then((response) => response.body?.cancel()).catch(() => undefined)
    }
    if (signal.aborted) abort()
    signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', abort)
    })
  })
}

async function request(run: AnswerRun, connection: StoredConnection, ask: Ask, message: AnswerMessage): Promise<Outcome> {
  const { deps, chat, signal, catalog } = run
  if (signal.aborted) return { kind: 'aborted' }
  const limits = catalog.limits(connection, chat.state.model)
  const fitted = fitting(ask.turns, limits.context)
  ask.trimmed = fitted.trimmed
  const maxTokens = Math.min(limits.output ?? DEFAULT_OUTPUT, OUTPUT_MAX, Math.floor(limits.context * OUTPUT_SHARE))
  const body = { model: chat.state.model, max_tokens: maxTokens, stream: true, messages: requestMessages(fitted.turns) }
  const response = await untilAborted(deps.ask(connection.id, body, signal), signal)
  if (response === undefined) return { kind: 'aborted' }
  return readAnswer(
    response,
    (text) => {
      message.add(text)
    },
    signal,
  )
}

async function outcomeOf(run: AnswerRun, ask: Ask, message: AnswerMessage): Promise<Outcome> {
  try {
    const list = await loadConnections(run.deps.store.settings)
    const connection = list?.find((c) => c.id === run.chat.state.connectionId)
    if (connection === undefined) return { kind: 'failed', code: 'chat_connection_removed' }
    return await request(run, connection, ask, message)
  } catch (e) {
    if (run.signal.aborted) return { kind: 'aborted' }
    chatFailure(run.deps)(e)
    return { kind: 'failed', code: 'chat_unreachable' }
  }
}

function notesOf(run: AnswerRun, outcome: Outcome, ask: Ask, text: string): string[] {
  const { locale } = run.deps
  const note = (code: NoticeCode, params?: NoticeParams): string => t(locale, code, params)
  const notes: string[] = []
  if (outcome.kind === 'aborted') notes.push(note('chat_stopped'))
  if (outcome.kind === 'failed') notes.push(note(outcome.code, outcome.params))
  if (outcome.kind === 'done' && outcome.cut) notes.push(note('chat_cut'))
  if (outcome.kind === 'done' && text === '') notes.push(note('chat_empty'))
  if (ask.trimmed && run.chat.state.trimmed !== true) {
    notes.push(note('chat_trimmed'))
    run.chat.state.trimmed = true
  }
  return notes
}

async function conclude(run: AnswerRun, outcome: Outcome, ask: Ask, message: AnswerMessage): Promise<void> {
  const { chat, deps } = run
  if (outcome.kind === 'aborted' && run.stopping()) {
    await message.pause()
    return
  }
  const broke = outcome.kind === 'failed'
  if (broke) chat.wanted = false
  const notes = notesOf(run, outcome, ask, message.text)
  const stored = await message.finish(notes, broke ? [retryRow(deps, chat.id)] : [])
  if (stored !== undefined && broke) chat.state.failed = stored.id
  if (stored !== undefined && !broke && message.text !== '') chat.state.after[stored.id] = ask.upTo
  delete chat.state.pending
  await chat.save()
}

export async function answerOnce(run: AnswerRun): Promise<void> {
  const { deps, chat } = run
  const turns = await turnsOf(deps.store, chat.id, chat.state.after)
  const upTo = newestAsk(turns, chat.state.asked)
  if (upTo === undefined) return
  await clearRetry(run)
  chat.state.asked = upTo
  chat.state.pending = newUlid(deps.clock.now())
  await chat.save()
  const ask: Ask = { turns, trimmed: false, upTo }
  const message = new AnswerMessage(deps, chat.id)
  await conclude(run, await outcomeOf(run, ask, message), ask, message)
}
