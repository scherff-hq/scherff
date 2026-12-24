import { alarmEntrySchema, dashboardStateSchema, jobEntrySchema } from '@scherff/sdk'
import { z } from 'zod'

export { boardPatch } from './dashboard-patch'

const ids = z.array(z.string()).optional()

export const dashboardPatchSchema = z.object({
  set: dashboardStateSchema
    .omit({ alarms: true, jobs: true, plugins: true })
    .partial()
    .extend({ plugins: dashboardStateSchema.shape.plugins.unwrap().optional() }),
  unset: z.array(z.string()),
  lists: z.object({
    alarms: z.object({ put: z.array(alarmEntrySchema), ids }).optional(),
    jobs: z.object({ put: z.array(jobEntrySchema), ids }).optional(),
  }),
})

export const dashboardFrameSchema = z.object({ kind: z.literal('dashboard'), seq: z.number().int().nonnegative(), patch: dashboardPatchSchema })
