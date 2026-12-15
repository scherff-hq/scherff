import { z } from 'zod'

export const PUSH_TOKEN_MIN = 20
export const PUSH_TOKEN_MAX = 4096

export const pushRegisterRequestSchema = z.object({
  token: z.string().min(PUSH_TOKEN_MIN).max(PUSH_TOKEN_MAX),
})

export const presenceRequestSchema = z.object({
  visible: z.boolean(),
  clientId: z.string().min(1).max(100).optional(),
  idleSeconds: z.number().int().min(0).optional(),
})

export type PushRegisterRequest = z.output<typeof pushRegisterRequestSchema>
export type PresenceRequest = z.output<typeof presenceRequestSchema>
