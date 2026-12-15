import { z } from 'zod'
import { AGENT_ERROR_CODES } from './error-codes'

export const agentErrorCodeSchema = z.enum(AGENT_ERROR_CODES)

export type AgentErrorCode = z.infer<typeof agentErrorCodeSchema>

export const errorParamsSchema = z.record(z.string(), z.union([z.string(), z.number()]))

export const agentErrorSchema = z.object({
  code: agentErrorCodeSchema,
  params: errorParamsSchema.optional(),
  detail: z.string().optional(),
})

export type AgentError = z.infer<typeof agentErrorSchema>

export const noticeSchema = z.object({ code: agentErrorCodeSchema, params: errorParamsSchema.optional() })

export type Notice = z.infer<typeof noticeSchema>
