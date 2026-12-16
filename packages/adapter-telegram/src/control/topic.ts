import type { AdapterContext, AdapterKv } from '@scherff/sdk'
import { z } from 'zod'

const KEY = 'control'

const stateSchema = z.object({ threadId: z.number().int(), messageId: z.number().int() })

export type ControlState = z.infer<typeof stateSchema>

export async function loadControl(kv: AdapterKv): Promise<ControlState | undefined> {
  const parsed = stateSchema.safeParse(await kv.get(KEY))
  return parsed.success ? parsed.data : undefined
}

export function saveControl(kv: AdapterKv, state: ControlState): Promise<void> {
  return kv.put(KEY, state)
}

export async function controlConversationId(ctx: AdapterContext): Promise<string | undefined> {
  return (await ctx.conversations()).find((conversation) => conversation.kind === 'control')?.id
}
