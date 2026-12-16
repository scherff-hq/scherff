import { z } from 'zod'

export const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/

export const ulidSchema = z.string().regex(ULID_PATTERN)

export type Ulid = z.infer<typeof ulidSchema>
