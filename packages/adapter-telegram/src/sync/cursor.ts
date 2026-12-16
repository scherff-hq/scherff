import type { AdapterContext } from '@scherff/sdk'

const KEY = 'cursor'

export async function loadCursor(ctx: AdapterContext): Promise<number> {
  const stored = await ctx.kv.get(KEY)
  return typeof stored === 'number' ? stored : await ctx.lastSeq()
}

export function saveCursor(ctx: AdapterContext, seq: number): Promise<void> {
  return ctx.kv.put(KEY, seq)
}
