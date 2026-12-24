import { z } from 'zod'

export { API_HEADER, API_QUERY, API_VERSION, DASHBOARD_PATCH_API, MISSED_EVENTS_API, READ_TICK_API } from './version'

export const DEVICE_NAME_MAX = 60
export const APP_VERSION_MAX = 32
export const CLIENT_KEY_MAX = 64

export const devicePlatformSchema = z.enum(['android', 'desktop'])

export const deviceSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  name: z.string().min(1).max(DEVICE_NAME_MAX),
  platform: devicePlatformSchema,
  appVersion: z.string().min(1).max(APP_VERSION_MAX),
  createdAt: z.number(),
  lastSeen: z.number(),
})

export const listedDeviceSchema = deviceSchema.extend({ current: z.boolean() })

export const pairRequestSchema = z.object({
  code: z.string().length(43),
  name: z.string().min(1).max(DEVICE_NAME_MAX),
  platform: devicePlatformSchema,
  appVersion: z.string().min(1).max(APP_VERSION_MAX),
})

export const pairResponseSchema = z.object({
  token: z.string().length(43),
  device: listedDeviceSchema,
  apiVersion: z.number().int().positive(),
})

export const devicesResponseSchema = z.object({ devices: z.array(listedDeviceSchema) })

export const deviceRevokeRequestSchema = z.object({ id: deviceSchema.shape.id })

export const devicePairLinkResponseSchema = z.object({ link: z.string(), expiresAt: z.number() })

export const devicesFrameSchema = z.object({ kind: z.literal('devices'), devices: z.array(deviceSchema) })

export const beatFrameSchema = z.object({ kind: z.literal('beat') })

export type DeviceRecord = z.infer<typeof deviceSchema>
export type ListedDevice = z.infer<typeof listedDeviceSchema>
export type PairRequest = z.infer<typeof pairRequestSchema>
export type DevicesFrame = z.infer<typeof devicesFrameSchema>
export type PairLink = z.infer<typeof devicePairLinkResponseSchema>
