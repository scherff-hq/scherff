import { t } from '@scherff/sdk'
import type { IntentResult, PluginHandle } from '@scherff/sdk'
import type { z } from 'zod'
import { refuse } from '../input/common'
import type { Chats } from './chats'
import { historyFile, turnsOf } from './history'
import type { payloads } from './payloads'
import type { Chat } from './state'

type Target = z.infer<typeof payloads.move>
type ChatHandle = Pick<PluginHandle, 'files' | 'startSession'>

async function startSession(chats: Chats, chat: Chat, plugin: ChatHandle, target: Target): Promise<IntentResult> {
  const { deps } = chats
  const { conversationId, machineId, cwd, provider, accountId, model } = target
  const turns = await turnsOf(deps.store, chat.id, chat.state.after)
  const file = await plugin.files.put(historyFile(turns), 'chat.md', 'text/markdown')
  if (!file.ok) return file
  const started = await plugin.startSession({
    conversationId,
    machineId,
    cwd,
    name: '',
    prompt: t(deps.locale, 'chat_move_prompt'),
    files: [file.file],
    ...(provider === undefined ? {} : { provider }),
    ...(accountId === undefined ? {} : { accountId }),
    ...(model === undefined ? {} : { model }),
  })
  return started.ok ? { ok: true, conversationId } : started
}

export async function moveChat(chats: Chats, chat: Chat, plugin: ChatHandle, target: Target): Promise<IntentResult> {
  if (chat.running !== undefined || chat.moving) return refuse('session_busy')
  chat.moving = true
  try {
    return await startSession(chats, chat, plugin, target)
  } finally {
    if ((await chats.deps.store.conversations.get(chat.id))?.kind === 'session') await chats.release(chat)
    else {
      chat.moving = false
      if (chat.wanted) chats.kick(chat)
    }
  }
}
