import { jobProgressShape } from '@scherff/protocol'
import { z } from 'zod'
import { ulidSchema } from './ids'

const time = z.number().int().nonnegative()

export const jobEntrySchema = z.object({
  id: z.string().min(1),
  machineId: z.string(),
  machineName: z.string().optional(),
  machineOnline: z.boolean().optional(),
  conversationId: ulidSchema.optional(),
  ...jobProgressShape,
  silent: z.boolean(),
  startedAt: time,
  activityAt: time,
  updatedAt: time,
  endedAt: time.optional(),
  archivedAt: time.optional(),
})

export type JobEntry = z.infer<typeof jobEntrySchema>
