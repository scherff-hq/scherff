import { z } from 'zod'

const optionsSchema = z.strictObject({
  token: z.string().regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, { error: 'must look like a Telegram bot token' }),
  chatId: z.number().int(),
  ownerId: z.number().int(),
  apiBase: z.url({ protocol: /^https?$/ }).default('https://api.telegram.org'),
  tableWidth: z.number().int().min(10).max(200).default(36),
  locale: z.enum(['en', 'tr']).optional(),
  webLogin: z.strictObject({ command: z.array(z.string().min(1)).min(1) }).optional(),
})

export type TelegramOptions = z.output<typeof optionsSchema>

export function parseOptions(options: unknown): TelegramOptions {
  const parsed = optionsSchema.safeParse(options)
  if (parsed.success) return parsed.data
  const detail = parsed.error.issues.map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : 'options'}: ${issue.message}`).join('; ')
  throw new Error(`Invalid telegram adapter options: ${detail}`, { cause: parsed.error })
}
