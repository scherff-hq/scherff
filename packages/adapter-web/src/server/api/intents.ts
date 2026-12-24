import { CHAT_PLUGIN } from '@scherff/sdk'
import type { AdapterContext, IntentResult } from '@scherff/sdk'
import { intentRequestSchema } from '@scherff/client/schemas'
import type { IntentRequest } from '@scherff/client/schemas'
import type { ClientKeys } from './client-keys'
import type { ClientState } from './client-state'
import { answer, badRequest, readJson } from './http'
import type { Route } from './routes'

async function startInFolder(
  ctx: AdapterContext,
  state: ClientState,
  intent: Extract<IntentRequest, { type: 'perform' }>,
  folderId: string,
): Promise<Response> {
  const { action } = intent
  const chat = action.type === 'plugin.action' && action.plugin === CHAT_PLUGIN && action.kind === 'start'
  if (action.type !== 'session.start' && !chat) return badRequest()
  const ref = await state.expectLaunch(folderId)
  if (ref === undefined) return badRequest()
  let result: IntentResult
  try {
    result = await ctx.send({ type: 'perform', action: action.type === 'session.start' ? { ...action, ref } : action })
  } catch (error) {
    state.forgetLaunch(ref)
    throw error
  }
  if (!result.ok) state.forgetLaunch(ref)
  else if (chat) await state.placeLaunch(ref, result.conversationId)
  return answer(result)
}

export function intentRoute(ctx: AdapterContext, state: ClientState, keys: ClientKeys): Route {
  return {
    method: 'POST',
    path: 'api/intent',
    async handle(call) {
      const intent = await readJson(call.request, intentRequestSchema)
      if (intent instanceof Response) return intent
      if (intent.type === 'userMessage') {
        const { clientKey, ...message } = intent
        if (clientKey === undefined) return answer(await ctx.send(message))
        const keyed = { ...message, clientKey: `${call.session.id}:${clientKey}` }
        return answer(await keys.run(call.session.id, clientKey, () => ctx.send(keyed)))
      }
      if (intent.type !== 'perform') return answer(await ctx.send(intent))
      const { folderId, ...rest } = intent
      if (folderId !== undefined) return startInFolder(ctx, state, intent, folderId)
      return answer(await ctx.send(rest))
    },
  }
}
