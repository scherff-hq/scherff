import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { writeFileAtomic } from '../util/fs'
import type { ManifestRecord } from './types'

const manifestSchema = z.object({
  entries: z.array(z.object({ file: z.string().min(1), name: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) })),
})

export class Manifest {
  private records: ManifestRecord[]

  private constructor(
    private readonly path: string,
    records: ManifestRecord[],
  ) {
    this.records = records
  }

  static load(path: string): Manifest {
    if (!existsSync(path)) return new Manifest(path, [])
    return new Manifest(path, manifestSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).entries)
  }

  find(file: string, name: string): ManifestRecord | undefined {
    return this.records.find((record) => record.file === file && record.name === name)
  }

  forFile(file: string): ManifestRecord[] {
    return this.records.filter((record) => record.file === file)
  }

  set(file: string, name: string, sha256: string): void {
    this.delete(file, name)
    this.records.push({ file, name, sha256 })
  }

  delete(file: string, name: string): void {
    this.records = this.records.filter((record) => !(record.file === file && record.name === name))
  }

  save(): void {
    writeFileAtomic(this.path, JSON.stringify({ entries: this.records }, null, 2) + '\n', 0o600)
  }
}
