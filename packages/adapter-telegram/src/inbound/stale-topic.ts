import { ui } from '../i18n/ui'
import { say } from './env'
import type { InboundEnv } from './env'
import { attachmentOf } from './files'
import type { MessageView } from './updates'

const PREFIX = 'stale:'
const GENERAL_TOPIC = 1

function hasContent(message: MessageView): boolean {
  return (message.text !== undefined && message.text.trim() !== '') || attachmentOf(message) !== undefined
}

export async function noticeStaleTopic(env: InboundEnv, message: MessageView): Promise<void> {
  const threadId = message.message_thread_id
  if (threadId === undefined || threadId === GENERAL_TOPIC || !hasContent(message)) return
  const key = `${PREFIX}${String(threadId)}`
  if ((await env.ctx.kv.get(key)) !== undefined) return
  await say(env, threadId, ui(env.locale, 'topic.stale'))
  await env.ctx.kv.put(key, env.now())
}
