import { z } from 'zod'
import { connectionLabelSchema } from './connections'
import {
  OWN_AGENT_COMMAND_MAX,
  OWN_AGENT_MODE_ID_MAX,
  OWN_AGENT_MODE_TEXT_MAX,
  OWN_AGENT_MODES_MAX,
  TOOLKIT_NAME_MAX,
  TOOLKIT_NAMES_MAX,
  TOOLKIT_VALUE_MAX,
} from './limits'
import { TOOLKIT_ENV_NAME } from './toolkit-names'

export const ownAgentModeSchema = z.object({
  id: z.string().min(1).max(OWN_AGENT_MODE_ID_MAX),
  name: z.string().max(OWN_AGENT_MODE_TEXT_MAX),
  description: z.string().max(OWN_AGENT_MODE_TEXT_MAX).optional(),
})

export type OwnAgentMode = z.infer<typeof ownAgentModeSchema>

export const ownAgentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  modes: z.array(ownAgentModeSchema).max(OWN_AGENT_MODES_MAX),
  mode: z.string().min(1).optional(),
})

export type OwnAgent = z.infer<typeof ownAgentSchema>

export const ownAgentInputSchema = z.object({
  label: connectionLabelSchema,
  command: z.string().trim().min(1).max(OWN_AGENT_COMMAND_MAX),
  env: z
    .record(z.string().max(TOOLKIT_NAME_MAX).regex(TOOLKIT_ENV_NAME), z.string().max(TOOLKIT_VALUE_MAX))
    .refine((env) => Object.keys(env).length <= TOOLKIT_NAMES_MAX, { error: 'too many variables' }),
})

export type OwnAgentInput = z.infer<typeof ownAgentInputSchema>
