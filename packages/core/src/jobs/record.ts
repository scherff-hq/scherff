import { jobSnapshotSchema } from '@scherff/protocol'
import { z } from 'zod'

export const jobRecordSchema = z.object({
  machineId: z.string().min(1),
  conversationId: z.string().optional(),
  archivedAt: z.number().int().nonnegative().optional(),
  deletedAt: z.number().int().nonnegative().optional(),
  job: jobSnapshotSchema,
  notified: z.object({
    fail: z.number().int().nonnegative(),
    failAt: z.number().int().optional(),
    diff: z.number().int().nonnegative(),
    diffAt: z.number().int().optional(),
    silent: z.boolean(),
    ended: z.boolean(),
  }),
})

export type JobRecord = z.infer<typeof jobRecordSchema>
export type Notified = JobRecord['notified']

export const JOBS_KV = 'jobs'

export const recordKey = (machineId: string, jobId: string): string => `${machineId}/${jobId}`
