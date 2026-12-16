import { z } from 'zod'
import { QUOTA_WAIT_SECONDS_DEFAULT, QUOTA_WAIT_SECONDS_MAX } from '@scherff/client'

const optionsSchema = z.strictObject({
  port: z.number().int().min(0).max(65535).default(7788),
  hostname: z.string().min(1).default('127.0.0.1'),
  basePath: z
    .string()
    .regex(/^\/([A-Za-z0-9._~-]+\/)*$/, { error: 'must start and end with a slash' })
    .default('/'),
  publicOrigin: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
  trustProxy: z.boolean().default(false),
  locale: z.enum(['en', 'tr']).optional(),
  deviceIdleDays: z.number().int().min(1).nullable().default(180),
  appId: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/, { error: 'must be an Android application id' })
    .default('com.scherffhq.mobile'),
  notificationRetentionDays: z.number().int().min(1).default(30),
  notificationDelaySeconds: z.number().int().min(0).default(8),
  presenceIdleSeconds: z.number().int().min(1).default(120),
  pushTitleMaxChars: z.number().int().min(1).default(80),
  pushPreviewMaxChars: z.number().int().min(1).default(140),
  fcmServiceAccountFile: z.string().min(1).optional(),
  otaMaxUploadBytes: z
    .number()
    .int()
    .min(1)
    .default(256 * 1024 * 1024),
  otaAdminHostname: z.string().min(1).default('127.0.0.1'),
  otaAdminPort: z.number().int().min(0).max(65535).default(7789),
  otaKeepApks: z.number().int().min(1).default(5),
  otaKeepDesktop: z.number().int().min(1).default(5),
  quotaWaitSeconds: z.number().int().min(1).max(QUOTA_WAIT_SECONDS_MAX).default(QUOTA_WAIT_SECONDS_DEFAULT),
})

export type WebOptions = z.output<typeof optionsSchema>

export function parseOptions(options: unknown): WebOptions {
  const parsed = optionsSchema.safeParse(options)
  if (parsed.success) return parsed.data
  const detail = parsed.error.issues.map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : 'options'}: ${issue.message}`).join('; ')
  throw new Error(`Invalid web adapter options: ${detail}`, { cause: parsed.error })
}
