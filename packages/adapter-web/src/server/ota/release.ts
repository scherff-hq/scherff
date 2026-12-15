import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { z } from 'zod'
import { createDiskFiles, STALE_PARTIAL_MS, TooLarge, writeJsonAtomic } from './storage'

export class CorruptManifest extends Error {
  constructor(
    readonly path: string,
    detail: string,
  ) {
    super(`release manifest ${path} is unreadable: ${detail}`)
  }
}

type PublishResult = 'ok' | 'stale' | 'too-large'

interface ReleaseUpload<Entry> {
  manifest: string
  file: string
  stale: (current: Entry) => boolean
  build: (path: string) => Promise<Entry>
}

export interface ReleaseStore<Entry> {
  latest: (manifest: string) => Promise<Entry | undefined>
  publish: (upload: ReleaseUpload<Entry>, body: ReadableStream<Uint8Array> | null) => Promise<PublishResult>
  serve: (file: string) => Promise<Response>
  sweep: (olderThanMs: number) => Promise<void>
}

export function createReleaseStore<Entry>(
  dir: string,
  maxUploadBytes: number,
  schema: z.ZodType<Entry>,
  prune: (dir: string) => Promise<void>,
): ReleaseStore<Entry> {
  const files = createDiskFiles(dir, maxUploadBytes)

  async function latest(manifest: string): Promise<Entry | undefined> {
    const path = join(dir, manifest)
    const file = Bun.file(path)
    if (!(await file.exists())) return undefined
    let raw: unknown
    try {
      raw = await file.json()
    } catch (error) {
      throw new CorruptManifest(path, String(error))
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success) throw new CorruptManifest(path, parsed.error.message)
    return parsed.data
  }

  let queue: Promise<unknown> = Promise.resolve()

  async function publish(upload: ReleaseUpload<Entry>, body: ReadableStream<Uint8Array> | null): Promise<PublishResult> {
    const current = await latest(upload.manifest)
    if (current !== undefined && upload.stale(current)) return 'stale'
    await mkdir(dir, { recursive: true })
    try {
      await files.write(upload.file, body)
    } catch (error) {
      if (error instanceof TooLarge) return 'too-large'
      throw error
    }
    await writeJsonAtomic(join(dir, upload.manifest), await upload.build(files.path(upload.file)))
    await prune(dir)
    await files.sweep(STALE_PARTIAL_MS)
    return 'ok'
  }

  return {
    latest,
    publish(upload, body) {
      const run = queue.then(() => publish(upload, body))
      queue = run.catch(() => undefined)
      return run
    },
    serve: (file) => files.serve(file),
    sweep: (olderThanMs) => files.sweep(olderThanMs),
  }
}
