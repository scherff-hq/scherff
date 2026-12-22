import { z } from 'zod'

export const connectionChecksSchema = z.object({ auto: z.boolean(), jev: z.boolean(), ask: z.boolean() })

export type ConnectionChecks = z.infer<typeof connectionChecksSchema>
