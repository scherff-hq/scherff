import { appendFileSync, chmodSync, closeSync, mkdirSync, openSync, readSync, rmSync, statSync } from 'node:fs'
import { isAbsolute, join, sep } from 'node:path'
import { FILE_DONE_TIMEOUT_MS, FILE_OFFER_MAX_BYTES, FILE_PUT_MAX_BYTES, agentErrorCodeSchema, type AgentErrorCode, type CommandArgs } from '@scherff/protocol'
import { fromBase64, inboxName, toBase64 } from '../util/files'
import { AgentFailure } from '../util/failure'
import type { FileResult } from '../local/results'
import type { CoreContext } from './context'

const CAPTION_MAX = 1024
const RANDOM_CHARS = 4

interface Incoming {
  path: string
  size: number
}

interface Offer {
  path: string
  size: number
  resolve(r: FileResult): void
  timer: unknown
}

export class FileService {
  private readonly incoming = new Map<string, Incoming>()
  private readonly offers = new Map<string, Offer>()

  constructor(private readonly ctx: CoreContext) {}

  put(args: CommandArgs<'filePut'>): { path?: string } {
    const dir = this.ctx.deps.inboxDir
    if (!dir) throw new AgentFailure('not_implemented', { command: 'filePut' })
    if (!this.ctx.deps.sessions().some((s) => s.tag === args.tag && s.connected)) throw new AgentFailure('session_not_connected', { tag: args.tag })
    let t = this.incoming.get(args.transferId)
    if (!t) {
      if (args.offset !== 0) throw new AgentFailure('unknown_transfer')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      t = { path: join(dir, inboxName(args.name, new Date(this.ctx.clock.now()), this.ctx.newId().slice(0, RANDOM_CHARS))), size: 0 }
      this.incoming.set(args.transferId, t)
    }
    const bytes = fromBase64(args.data)
    try {
      if (args.offset !== t.size) throw new AgentFailure('file_bad_chunk', { expected: t.size, got: args.offset })
      if (t.size + bytes.length > FILE_PUT_MAX_BYTES) throw new AgentFailure('file_too_large', { max: FILE_PUT_MAX_BYTES })
      appendFileSync(t.path, bytes, { mode: 0o600 })
      t.size += bytes.length
    } catch (e) {
      this.incoming.delete(args.transferId)
      rmSync(t.path, { force: true })
      throw e
    }
    if (args.done !== true) return {}
    this.incoming.delete(args.transferId)
    chmodSync(t.path, 0o600)
    return { path: t.path }
  }

  offer(tag: string, path: string, caption?: string): Promise<FileResult> {
    const checked = inspect(path)
    if ('error' in checked) return Promise.resolve({ ok: false, error: checked.error })
    const { size } = checked
    const fileId = this.ctx.newId()
    const reply = new Promise<FileResult>((resolve) => {
      const timer = this.ctx.clock.setTimeout(() => {
        this.settle(fileId, { ok: false, error: 'hub_timeout' })
      }, FILE_DONE_TIMEOUT_MS)
      this.offers.set(fileId, { path, size, resolve, timer })
    })
    const name = path.split(sep).pop() ?? 'file'
    const sent = this.ctx.send({ type: 'fileOffer', fileId, tag, name, size, ...(caption ? { caption: caption.slice(0, CAPTION_MAX) } : {}) })
    if (!sent) this.settle(fileId, { ok: false, error: 'hub_offline' })
    return reply
  }

  get(args: CommandArgs<'fileGet'>): { data: string } {
    const offer = this.offers.get(args.fileId)
    if (!offer) throw new AgentFailure('unknown_transfer')
    const length = Math.max(0, Math.min(args.length, offer.size - args.offset))
    const buf = new Uint8Array(length)
    const fd = openSync(offer.path, 'r')
    try {
      readSync(fd, buf, 0, length, args.offset)
    } finally {
      closeSync(fd)
    }
    return { data: toBase64(buf) }
  }

  done(args: CommandArgs<'fileDone'>): Record<string, never> {
    this.settle(args.fileId, args.ok ? { ok: true } : { ok: false, error: codeOf(args.error) })
    return {}
  }

  private settle(fileId: string, result: FileResult): void {
    const offer = this.offers.get(fileId)
    if (!offer) return
    this.offers.delete(fileId)
    this.ctx.clock.clearTimeout(offer.timer)
    offer.resolve(result)
  }
}

function codeOf(error: string | undefined): AgentErrorCode {
  const parsed = agentErrorCodeSchema.safeParse(error)
  return parsed.success ? parsed.data : 'internal'
}

function inspect(path: string): { error: AgentErrorCode } | { size: number } {
  if (!isAbsolute(path)) return { error: 'invalid_command' }
  let size: number
  try {
    const st = statSync(path)
    if (!st.isFile()) return { error: 'file_unreadable' }
    size = st.size
  } catch {
    return { error: 'file_unreadable' }
  }
  if (size === 0) return { error: 'file_empty' }
  if (size > FILE_OFFER_MAX_BYTES) return { error: 'file_too_large' }
  return { size }
}
