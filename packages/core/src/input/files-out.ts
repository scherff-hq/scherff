import { FILE_CHUNK_BYTES } from '@scherff/protocol'
import type { AgentToHub } from '@scherff/protocol'
import { hubKey } from '../sessions/directory'
import type { InputDeps } from './common'
import { mimeOf } from './files-in'

export type FileOffer = Extract<AgentToHub, { type: 'fileOffer' }>

const ERROR_MAX = 500

export class FilesOut {
  constructor(private readonly deps: InputDeps) {}

  async deliver(machineId: string, offer: FileOffer): Promise<void> {
    const { deps } = this
    const done = async (ok: boolean, error?: string): Promise<void> => {
      try {
        await deps.command(machineId, 'fileDone', {
          fileId: offer.fileId,
          ok,
          ...(error === undefined || error === '' ? {} : { error: error.slice(0, ERROR_MAX) }),
        })
      } catch (e) {
        deps.log('files')(e)
      }
    }
    try {
      const s = deps.directory.get(hubKey(machineId, offer.tag))
      const conversationId = s?.conversationId
      if (s?.connected !== true || deps.directory.isStale(s) || conversationId === undefined) throw new Error('session is not connected')
      const bytes = await this.fetch(machineId, offer)
      const ref = await deps.store.files.put(bytes, offer.name, mimeOf(offer.name))
      const notify = (await deps.store.settings.mode()) === 'away'
      await deps.serial(s.key, async () => {
        await deps.records.createMessage({
          conversationId,
          author: { kind: 'session' },
          blocks: [{ type: 'file', ...ref, ...(offer.caption === undefined ? {} : { caption: offer.caption }) }],
          notify,
        })
      })
      await done(true)
    } catch (e) {
      await done(false, e instanceof Error ? e.message : String(e))
    }
  }

  private async fetch(machineId: string, offer: FileOffer): Promise<Uint8Array> {
    const bytes = new Uint8Array(offer.size)
    for (let offset = 0; offset < offer.size;) {
      const length = Math.min(FILE_CHUNK_BYTES, offer.size - offset)
      const reply = await this.deps.command(machineId, 'fileGet', { fileId: offer.fileId, offset, length })
      const chunk = new Uint8Array(Buffer.from(reply.data, 'base64'))
      if (chunk.byteLength !== length) throw new Error('file changed while sending')
      bytes.set(chunk, offset)
      offset += length
    }
    return bytes
  }
}
