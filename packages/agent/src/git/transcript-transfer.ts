import { mkdirSync, existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { OMITTED_TYPE } from '@scherff/protocol'
import { parseObject, type JsonObject } from '../transcript/json'
import { encodeCwd } from '../transcript/resume-index'
import { AgentFailure } from '../util/failure'
import { writeFileAtomic } from '../util/fs'
import { validSessionId } from './remote'

export const MAX_TRANSFER_BYTES = 256 * 1024 * 1024

const OMITTED_KEYS = 2

export function isOmitted(obj: JsonObject | undefined): boolean {
  return obj?.type === OMITTED_TYPE && Object.keys(obj).length === OMITTED_KEYS && typeof obj.bytes === 'number'
}

export function rewriteTranscript(lines: string[], targetPath: string): { lines: string[]; dropped: number } {
  const out: string[] = []
  let dropped = 0
  for (const line of lines) {
    if (!line.trim()) continue
    const obj = parseObject(line)
    if (isOmitted(obj)) {
      dropped++
      continue
    }
    if (obj && typeof obj.cwd === 'string' && obj.cwd !== targetPath) out.push(JSON.stringify({ ...obj, cwd: targetPath }))
    else out.push(line)
  }
  return { lines: out, dropped }
}

export { endsTurn } from '@scherff/protocol'

export function placeTranscript(configDir: string, targetPath: string, sessionId: string, lines: string[], now: number): { path: string; backup?: string } {
  if (!validSessionId(sessionId)) throw new AgentFailure('invalid_command', { field: 'sessionId' })
  const dir = join(configDir, 'projects', encodeCwd(targetPath))
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, `${sessionId}.jsonl`)
  let backup: string | undefined
  if (existsSync(path)) {
    backup = `${path}.bak-${String(now)}`
    renameSync(path, backup)
  }
  writeFileAtomic(path, lines.length ? `${lines.join('\n')}\n` : '')
  return backup === undefined ? { path } : { path, backup }
}

interface Transfer {
  sessionId: string
  lines: string[]
  bytes: number
}

export class TransferBuffer {
  private transfers = new Map<string, Transfer>()

  add(transferId: string, sessionId: string, lines: string[]): number {
    let t = this.transfers.get(transferId)
    if (t?.sessionId !== sessionId) {
      for (const [id, other] of [...this.transfers]) if (other.sessionId === sessionId) this.transfers.delete(id)
      t = { sessionId, lines: [], bytes: 0 }
      this.transfers.set(transferId, t)
    }
    t.bytes += lines.reduce((sum, l) => sum + Buffer.byteLength(l, 'utf8') + 1, 0)
    if (t.bytes > MAX_TRANSFER_BYTES) {
      this.transfers.delete(transferId)
      throw new AgentFailure('handoff_too_large')
    }
    t.lines.push(...lines)
    return t.lines.length
  }

  take(transferId: string, sessionId: string): string[] | undefined {
    const t = this.transfers.get(transferId)
    if (t?.sessionId !== sessionId) return undefined
    this.transfers.delete(transferId)
    return t.lines
  }
}
