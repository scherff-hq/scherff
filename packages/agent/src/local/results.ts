import { agentErrorCodeSchema } from '@scherff/protocol'
import { z } from 'zod'

export const fileResultSchema = z.object({ ok: z.boolean(), error: agentErrorCodeSchema.optional() })

export type FileResult = z.infer<typeof fileResultSchema>

export const handoffResultSchema = z.object({ ok: z.boolean(), title: z.string().optional(), error: agentErrorCodeSchema.optional() })

export type HandoffResult = z.infer<typeof handoffResultSchema>
