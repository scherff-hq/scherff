import type { AdapterKv } from '@scherff/sdk'

const PREFIX = 'deleted:'

export async function isDeleted(kv: AdapterKv, conversationId: string): Promise<boolean> {
  return (await kv.get(`${PREFIX}${conversationId}`)) === true
}

export function markDeleted(kv: AdapterKv, conversationId: string): Promise<void> {
  return kv.put(`${PREFIX}${conversationId}`, true)
}
