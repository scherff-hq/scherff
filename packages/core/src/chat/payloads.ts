import { modelIdSchema } from '@scherff/protocol'
import { ulidSchema } from '@scherff/sdk'
import { z } from 'zod'

const TITLE_MAX = 200

const conversationId = ulidSchema
const chosen = { connectionId: z.string().min(1), model: modelIdSchema }

export const payloads = {
  start: z.object({ ...chosen, name: z.string().trim().max(TITLE_MAX).optional() }),
  model: z.object({ conversationId, ...chosen }),
  of: z.object({ conversationId }),
  move: z.object({
    conversationId,
    machineId: z.string().min(1),
    cwd: z.string().min(1),
    provider: z.string().min(1).optional(),
    accountId: z.string().min(1).optional(),
    model: modelIdSchema.optional(),
  }),
}
