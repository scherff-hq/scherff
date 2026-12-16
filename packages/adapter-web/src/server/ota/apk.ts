import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { createReleaseStore } from './release'

const MANIFEST = 'latest.json'

const latestSchema = z.strictObject({
  versionCode: z.number().int().positive(),
  versionName: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().nonnegative(),
  url: z.string().min(1),
  notes: z.string(),
})

type ApkLatest = z.output<typeof latestSchema>

export interface ApkStore {
  latest: () => Promise<ApkLatest | undefined>
  publish: (versionCode: number, versionName: string, notes: string, body: ReadableStream<Uint8Array> | null) => Promise<'ok' | 'stale' | 'too-large'>
  serve: (versionCode: number) => Promise<Response>
  sweep: (olderThanMs: number) => Promise<void>
}

export function createApkStore(dir: string, maxUploadBytes: number, keep: number, urlOf: (versionCode: number) => string): ApkStore {
  const nameOf = (versionCode: number): string => `${String(versionCode)}.apk`

  async function prune(root: string): Promise<void> {
    const codes = (await readdir(root))
      .map((name) => /^(\d+)\.apk$/.exec(name)?.[1])
      .filter((code): code is string => code !== undefined)
      .map(Number)
      .sort((a, b) => b - a)
    for (const code of codes.slice(keep)) await rm(join(root, nameOf(code)), { force: true })
  }

  const store = createReleaseStore(dir, maxUploadBytes, latestSchema, prune)

  async function describe(path: string, versionCode: number, versionName: string, notes: string): Promise<ApkLatest> {
    const hasher = new Bun.CryptoHasher('sha256')
    const file = Bun.file(path)
    for await (const chunk of file.stream()) hasher.update(chunk)
    return { versionCode, versionName, sha256: hasher.digest('hex'), size: file.size, url: urlOf(versionCode), notes }
  }

  return {
    latest: () => store.latest(MANIFEST),
    publish: (versionCode, versionName, notes, body) =>
      store.publish(
        {
          manifest: MANIFEST,
          file: nameOf(versionCode),
          stale: (current) => versionCode <= current.versionCode,
          build: (path) => describe(path, versionCode, versionName, notes),
        },
        body,
      ),
    serve: (versionCode) => store.serve(nameOf(versionCode)),
    sweep: store.sweep,
  }
}
