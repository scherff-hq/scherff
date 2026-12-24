import { isUnfinishedChatAnswer, t } from '@scherff/sdk'
import type { ChatDeps } from './deps'
import { createAnswer, markdown, retryRow } from './message'
import type { Chat } from './state'

const RECENT = 100

export async function recover(deps: ChatDeps, chat: Chat): Promise<void> {
  const { pending } = chat.state
  if (pending === undefined) return
  const recent = await deps.store.messages.page(chat.id, { limit: RECENT })
  const answer = recent.findLast((message) => message.author.kind === 'plugin' && message.id > pending)
  if (answer === undefined || isUnfinishedChatAnswer(answer)) {
    const note = markdown(t(deps.locale, 'chat_interrupted'))
    const actions = [retryRow(deps, chat.id)]
    const stored =
      answer === undefined
        ? await createAnswer(deps, chat.id, [note], { notify: true, actions })
        : await deps.records.updateMessage(answer.id, { blocks: [...answer.blocks, note], actions, notify: true })
    if (stored !== undefined) chat.state.failed = stored.id
  }
  delete chat.state.pending
  await chat.save()
}
