import type { FileContent, FileRef, Ulid } from '@scherff/sdk'
import { mkdirSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Clock } from '../util/clock'
import { newUlid } from '../util/ulid'
import { num } from './db'
import type { Db } from './db'

export interface FileRepo {
  put(bytes: Uint8Array, name: string, mime: string): Promise<FileRef>
  read(fileId: Ulid): Promise<FileContent | undefined>
}

export function blobPath(dir: string, fileId: Ulid): string {
  return join(dir, fileId)
}

export function removeBlob(dir: string, fileId: Ulid): void {
  rmSync(blobPath(dir, fileId), { force: true })
}

export function fileRepo(db: Db, home: string, clock: Clock): FileRepo {
  const dir = join(home, 'files')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return {
    async put(bytes, name, mime) {
      const fileId = newUlid(clock.now())
      await writeFile(blobPath(dir, fileId), bytes, { mode: 0o600 })
      await db.sql`insert into files (id, name, size, mime, created_at) values (${fileId}, ${name}, ${bytes.byteLength}, ${mime}, ${clock.now()})`
      return { fileId, name, size: bytes.byteLength, mime }
    },
    async read(fileId) {
      const rows = await db.sql<{ name: string; mime: string; size: unknown }[]>`select name, mime, size from files where id = ${fileId}`
      const row = rows[0]
      if (row === undefined) return undefined
      try {
        const bytes = new Uint8Array(await readFile(blobPath(dir, fileId)))
        return bytes.byteLength === num(row.size) ? { name: row.name, mime: row.mime, bytes } : undefined
      } catch {
        return undefined
      }
    },
  }
}
