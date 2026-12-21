import { z } from 'zod'
import {
  CONNECTION_KEY_MAX,
  CONNECTION_KEY_MIN,
  CONNECTION_LABEL_MAX,
  CONNECTION_MODELS_MAX,
  CONNECTION_MODEL_ID_MAX,
  CONNECTION_MODEL_LABEL_MAX,
} from './limits'

export const CONNECTION_KINDS = ['anthropic'] as const
export type ConnectionKind = (typeof CONNECTION_KINDS)[number]

const hasControlCharacter = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

export const connectionKeySchema = z
  .string()
  .trim()
  .min(CONNECTION_KEY_MIN)
  .max(CONNECTION_KEY_MAX)
  .regex(/^[\x21-\x7e]+$/)

export const connectionLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(CONNECTION_LABEL_MAX)
  .refine((value) => !hasControlCharacter(value))

export const modelIdSchema = z
  .string()
  .min(1)
  .max(CONNECTION_MODEL_ID_MAX)
  .regex(/^[A-Za-z0-9][\w.:/[\]-]*$/)

export const connectionModelSchema = z.object({ id: modelIdSchema, label: z.string().max(CONNECTION_MODEL_LABEL_MAX) })

export type ConnectionModel = z.infer<typeof connectionModelSchema>

export const hubConnectionSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{8}$/),
  kind: z.enum(CONNECTION_KINDS),
  label: connectionLabelSchema,
})

export type HubConnection = z.infer<typeof hubConnectionSchema>

export const accountApiSchema = z.object({
  kind: z.string(),
  models: z.array(connectionModelSchema).max(CONNECTION_MODELS_MAX),
  error: z.string().optional(),
  hub: z.literal(true).optional(),
})

export type AccountApi = z.infer<typeof accountApiSchema>
