import type { FileContent, FileRef, Ulid } from '@scherff/sdk'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Clock } from '../util/clock'
import { newUlid } from '../util/ulid'
import { num } from './db'
import type { Db } from './db'

export interface FileRepo {
  put(bytes: Uint8Array, name: string, mime: string): Promise<FileRef>
  read(fileId: Ulid): Promise<FileContent | undefined>
  poster(fileId: Ulid): Promise<Uint8Array | undefined>
}

export type PosterMaker = (videoPath: string, posterPath: string) => Promise<void>

const POSTER_TIMEOUT_MS = 10_000

export function blobPath(dir: string, fileId: Ulid): string {
  return join(dir, fileId)
}

export function posterPath(dir: string, fileId: Ulid): string {
  return join(dir, `${fileId}.poster.jpg`)
}

export function removeBlob(dir: string, fileId: Ulid): void {
  rmSync(blobPath(dir, fileId), { force: true })
  rmSync(posterPath(dir, fileId), { force: true })
}

const POSTER_SLOTS = 2
const POSTER_FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts'

const waiting: (() => void)[] = []
let running = 0

function takeSlot(timeoutMs: number): Promise<boolean> {
  if (running < POSTER_SLOTS) {
    running += 1
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    const grant = (): void => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      const at = waiting.indexOf(grant)
      if (at !== -1) waiting.splice(at, 1)
      resolve(false)
    }, timeoutMs)
    waiting.push(grant)
  })
}

function freeSlot(): void {
  const next = waiting.shift()
  if (next === undefined) running -= 1
  else next()
}

async function extractFrame(videoPath: string, target: string, offset: string, timeoutMs: number): Promise<'done' | 'timeout'> {
  const proc = Bun.spawn(
    [
      'ffmpeg',
      '-nostdin',
      '-y',
      '-loglevel',
      'error',
      '-threads',
      '1',
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      POSTER_FORMATS,
      '-ss',
      offset,
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      'scale=320:-2',
      '-q:v',
      '6',
      target,
    ],
    { env: process.env, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', timeout: timeoutMs, killSignal: 'SIGKILL' },
  )
  await proc.exited
  return proc.signalCode === 'SIGKILL' ? 'timeout' : 'done'
}

export const ffmpegPoster: PosterMaker = async (videoPath, target) => {
  const deadline = Date.now() + POSTER_TIMEOUT_MS
  if (!(await takeSlot(POSTER_TIMEOUT_MS))) return
  try {
    for (const offset of ['0.5', '0']) {
      const left = deadline - Date.now()
      if (left <= 0) break
      if ((await extractFrame(videoPath, target, offset, left)) === 'timeout') {
        rmSync(target, { force: true })
        return
      }
      if (existsSync(target)) return
    }
  } catch {
    return
  } finally {
    freeSlot()
  }
}

export function fileRepo(db: Db, home: string, clock: Clock, makePoster: PosterMaker = ffmpegPoster): FileRepo {
  const dir = join(home, 'files')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return {
    async put(bytes, name, mime) {
      const fileId = newUlid(clock.now())
      await writeFile(blobPath(dir, fileId), bytes, { mode: 0o600 })
      await db.sql`insert into files (id, name, size, mime, created_at) values (${fileId}, ${name}, ${bytes.byteLength}, ${mime}, ${clock.now()})`
      if (mime.startsWith('video/')) {
        try {
          await makePoster(blobPath(dir, fileId), posterPath(dir, fileId))
        } catch {
          rmSync(posterPath(dir, fileId), { force: true })
        }
      }
      return { fileId, name, size: bytes.byteLength, mime }
    },
    async poster(fileId) {
      try {
        return new Uint8Array(await readFile(posterPath(dir, fileId)))
      } catch {
        return undefined
      }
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
