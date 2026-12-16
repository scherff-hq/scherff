import type { Conversation, FileRef, IntentResult } from '@scherff/sdk'
import { OK, refuse } from '../input/common'
import type { InputExtension } from '../input/user-input'
import type { PluginHooksStore } from './services'

type Log = (scope: string) => (e: unknown) => void

async function attempt(log: Log, plugin: string, work: () => Promise<void> | void): Promise<IntentResult> {
  try {
    await work()
    return OK
  } catch (e) {
    log(`plugin:${plugin}`)(e)
    return refuse('internal')
  }
}

function owner(conversation: Conversation): string | undefined {
  return conversation.kind === 'plugin' ? conversation.plugin : undefined
}

export function pluginInput(hooks: PluginHooksStore, log: Log): InputExtension {
  return {
    async other(conversation, text, messageId) {
      const plugin = owner(conversation)
      const hook = plugin === undefined ? undefined : hooks.get(plugin)
      if (plugin === undefined || hook?.onUserMessage === undefined) return undefined
      return attempt(log, plugin, () => hook.onUserMessage?.(conversation, text, messageId))
    },
    async file(conversation: Conversation, file: FileRef, caption, messageId) {
      const plugin = owner(conversation)
      const hook = plugin === undefined ? undefined : hooks.get(plugin)
      if (plugin === undefined || hook?.onUserFile === undefined) return undefined
      return attempt(log, plugin, () => hook.onUserFile?.(conversation, file, caption, messageId))
    },
    async secret(conversation, text) {
      if (conversation.kind !== 'control') return undefined
      for (const [plugin, hook] of hooks) {
        try {
          if ((await hook.claimControlText?.(text)) === true) return OK
        } catch (e) {
          log(`plugin:${plugin}`)(e)
        }
      }
      return undefined
    },
  }
}
