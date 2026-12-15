import { ulidSchema } from '@scherff/sdk'
import { z } from 'zod'

export const NOTIFICATION_KINDS = ['reply', 'control_urgent'] as const

export const notificationSchema = z.object({
  id: ulidSchema,
  kind: z.enum(NOTIFICATION_KINDS),
  conversationId: ulidSchema,
  folderId: z.string().min(1).nullable(),
  messageId: ulidSchema,
  title: z.string(),
  preview: z.string(),
  createdAt: z.number(),
})

export const notificationFrameSchema = z.object({ kind: z.literal('notification'), notification: notificationSchema })

export type Notification = z.infer<typeof notificationSchema>
export type NotificationKind = Notification['kind']
