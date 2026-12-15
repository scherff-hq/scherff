import type { HubPlugin, HubPluginContext, Intent, IntentResult } from '@scherff/sdk'

export interface SamplePluginOptions {
  title: string
}

export function createPlugin(options: SamplePluginOptions): HubPlugin {
  return {
    id: 'sample',
    async start(ctx: HubPluginContext) {
      const conversation = await ctx.plugin.conversations.open({ title: options.title })
      ctx.plugin.actions({
        close: async (raw) => {
          if (typeof raw !== 'object' || raw === null) return { ok: false, code: 'invalid_command' }
          const closed = await ctx.plugin.conversations.close(conversation.id)
          return closed.ok ? { ok: true } : closed
        },
      })
      ctx.plugin.hooks({
        onUserMessage: async (target, text) => {
          await ctx.plugin.post(target.id, { blocks: [{ type: 'markdown', text }], notify: false })
        },
        onUserFile: async (target, file) => {
          await ctx.plugin.post(target.id, { blocks: [{ type: 'file', ...file }], notify: false })
        },
        claimControlText: (text) => text === 'claim',
      })
      ctx.plugin.onAgent('ping', (machineId, body) => {
        ctx.plugin.sendAgent(machineId, 'pong', body)
      })
      ctx.plugin.dashboardButtons([
        { id: 'open', label: { text: 'Open' }, action: { type: 'plugin.action', plugin: 'sample', kind: 'close', payload: { id: 'x' } } },
      ])
      const sent: Intent = { type: 'readMark', conversationId: conversation.id, messageId: conversation.id }
      const result: IntentResult = await ctx.send(sent)
      if (!result.ok) return
      await ctx.plugin.startSession({ machineId: 'm', cwd: '/tmp/x', name: options.title, prompt: 'hi', files: [] })
      await ctx.plugin.files.put(new Uint8Array([1]), 'a.txt', 'text/plain')
      ctx.plugin.clock.setTimeout(() => undefined, ctx.plugin.clock.now())
    },
    stop() {
      return Promise.resolve()
    },
  }
}
