import { closeSync, openSync, statSync } from 'node:fs'
import { assistantText, parseObject, userPrompt } from '@scherff/protocol'
import { readTailText, tailLines } from './tail'

export const EXCHANGE_TAIL_BYTES = 262144
const TAIL_GROWTH = 4

export { assistantText, userPrompt } from '@scherff/protocol'

export interface Exchange {
  prompt?: string
  reply?: string
}

function scanExchange(path: string, bytes: number): Exchange & { whole: boolean } {
  const fd = openSync(path, 'r')
  try {
    const tail = readTailText(fd, statSync(path).size, bytes)
    const out: Exchange & { whole: boolean } = { whole: !tail.truncated }
    for (const line of tailLines(tail)) {
      if (!line.trim()) continue
      const obj = parseObject(line)
      if (!obj || obj.isSidechain === true) continue
      const prompt = userPrompt(obj)
      if (prompt !== undefined) out.prompt = prompt
      const reply = assistantText(obj)
      if (reply !== undefined) out.reply = reply
    }
    return out
  } finally {
    closeSync(fd)
  }
}

export function lastExchange(path: string, bytes = EXCHANGE_TAIL_BYTES): Exchange {
  try {
    let found = scanExchange(path, bytes)
    if ((found.prompt === undefined || found.reply === undefined) && !found.whole) found = scanExchange(path, bytes * TAIL_GROWTH)
    const out: Exchange = {}
    if (found.prompt !== undefined) out.prompt = found.prompt
    if (found.reply !== undefined) out.reply = found.reply
    return out
  } catch {
    return {}
  }
}
