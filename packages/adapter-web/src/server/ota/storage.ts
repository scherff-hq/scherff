import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { createStorageAdapter, createStorageUri, parseStorageUri } from '@hot-updater/plugin-core'

const STORAGE_PROTOCOL = 'scherff-disk'
const STORAGE_BUCKET = 'ota'

const PARTIAL_SUFFIX = '.partial'
export const STALE_PARTIAL_MS = 60 * 60 * 1000

export class TooLarge extends Error {}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const partial = `${path}.${randomUUID()}${PARTIAL_SUFFIX}`
  await Bun.write(partial, JSON.stringify(value))
  await rename(partial, path)
}

export function safeKey(raw: string): string | undefined {
  const parts: string[] = []
  for (const segment of raw.split('/')) {
    let decoded: string
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      return undefined
    }
    if (decoded === '' || decoded === '.' || decoded === '..' || /[\\/\0]/.test(decoded) || decoded.endsWith(PARTIAL_SUFFIX)) return undefined
    parts.push(decoded)
  }
  return parts.join('/')
}

function limited(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen > max) throw new TooLarge('upload too large')
        controller.enqueue(chunk)
      },
    }),
  )
}

export interface DiskFiles {
  path: (key: string) => string
  write: (key: string, body: ReadableStream<Uint8Array> | null) => Promise<void>
  has: (key: string) => Promise<boolean>
  remove: (key: string) => Promise<void>
  serve: (key: string) => Promise<Response>
  sweep: (olderThanMs: number) => Promise<void>
}

export function createDiskFiles(root: string, maxUploadBytes: number): DiskFiles {
  const path = (key: string): string => join(root, key)
  return {
    path,
    async write(key, body) {
      const target = path(key)
      const partial = `${target}.${randomUUID()}${PARTIAL_SUFFIX}`
      await mkdir(dirname(target), { recursive: true })
      try {
        await Bun.write(partial, new Response(body === null ? new Uint8Array() : limited(body, maxUploadBytes)))
        await rename(partial, target)
      } catch (error) {
        await rm(partial, { force: true })
        throw error
      }
    },
    async has(key) {
      return (await stat(path(key)).catch(() => undefined))?.isFile() === true
    },
    async remove(key) {
      await rm(path(key), { force: true })
    },
    async sweep(olderThanMs) {
      const names = await readdir(root, { recursive: true }).catch(() => [])
      const cutoff = Date.now() - olderThanMs
      for (const name of names) {
        if (!name.endsWith(PARTIAL_SUFFIX)) continue
        const info = await stat(join(root, name)).catch(() => undefined)
        if (info?.isFile() === true && Math.floor(info.mtimeMs) <= cutoff) await rm(join(root, name), { force: true })
      }
    },
    async serve(key) {
      const file = Bun.file(path(key))
      if (!(await file.exists())) return new Response('not found', { status: 404 })
      return new Response(file, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(file.size) } })
    },
  }
}

export function createDiskStorage(files: DiskFiles, downloadUrl: (key: string) => string) {
  const keyOf = (storageUri: string): string => parseStorageUri(storageUri, STORAGE_PROTOCOL).key
  return createStorageAdapter({
    name: 'scherffDisk',
    protocol: STORAGE_PROTOCOL,
    async put({ key, body }) {
      await files.write(key, body)
      return { storageUri: createStorageUri({ protocol: STORAGE_PROTOCOL, bucket: STORAGE_BUCKET, key }) }
    },
    async get({ storageUri }) {
      const key = keyOf(storageUri)
      return { response: (await files.has(key)) ? await files.serve(key) : null }
    },
    async exists({ storageUri }) {
      return { exists: await files.has(keyOf(storageUri)) }
    },
    async delete({ storageUri }) {
      await files.remove(keyOf(storageUri))
      return { deleted: true }
    },
    getDownloadUrl({ storageUri }) {
      return Promise.resolve({ url: downloadUrl(keyOf(storageUri)) })
    },
  })
}
