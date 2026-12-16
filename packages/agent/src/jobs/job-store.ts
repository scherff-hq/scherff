import { existsSync, readFileSync } from 'node:fs'
import { jobPatternsSchema, jobSnapshotSchema } from '@scherff/protocol'
import { z } from 'zod'
import { writeFileAtomic } from '../util/fs'

export const storedJobSchema = jobSnapshotSchema.extend({
  offset: z.number().int().nonnegative(),
  patterns: jobPatternsSchema.optional(),
  pidStart: z.string().optional(),
  silenceMinutes: z.number().int().positive(),
  skippedLines: z.number().int().positive().optional(),
})

export type StoredJob = z.infer<typeof storedJobSchema>

export interface JobStore {
  load(): StoredJob[]
  save(jobs: StoredJob[]): void
}

export class FileJobStore implements JobStore {
  constructor(private readonly path: string) {}

  load(): StoredJob[] {
    if (!existsSync(this.path)) return []
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(this.path, 'utf8'))
    } catch {
      return []
    }
    if (!Array.isArray(raw)) return []
    return raw.flatMap((entry: unknown) => {
      const parsed = storedJobSchema.safeParse(entry)
      return parsed.success ? [parsed.data] : []
    })
  }

  save(jobs: StoredJob[]): void {
    writeFileAtomic(this.path, JSON.stringify(jobs, null, 2))
  }
}
