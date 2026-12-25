import { z } from 'zod'
import {
  CONNECTION_BASE_URL_MAX,
  CONNECTION_CONTEXT_MAX,
  CONNECTION_CONTEXT_MIN,
  CONNECTION_KEY_MAX,
  CONNECTION_KEY_MIN,
  CONNECTION_LABEL_MAX,
  CONNECTION_MODELS_MAX,
  CONNECTION_MODEL_ID_MAX,
  CONNECTION_MODEL_LABEL_MAX,
} from './limits'

export const CONNECTION_KINDS = ['anthropic', 'gemini', 'openai'] as const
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

export const connectionContextSchema = z.number().int().min(CONNECTION_CONTEXT_MIN).max(CONNECTION_CONTEXT_MAX)

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const MAPPED_IPV6 = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/

const embeddedIpv4 = (host: string): number[] | undefined => {
  const plain = IPV4.exec(host)
  if (plain) return plain.slice(1).map(Number)
  const mapped = MAPPED_IPV6.exec(host)
  if (!mapped) return undefined
  const high = Number.parseInt(mapped[1] ?? '', 16)
  const low = Number.parseInt(mapped[2] ?? '', 16)
  return [high >> 8, high & 255, low >> 8, low & 255]
}

const firstHextet = (host: string): number => Number.parseInt(host.slice(1).split(':')[0] ?? '', 16)

const isLinkLocal = (host: string): boolean => {
  const v4 = embeddedIpv4(host)
  if (v4) return v4[0] === 169 && v4[1] === 254
  const first = firstHextet(host)
  return host.startsWith('[') && first >= 0xfe80 && first <= 0xfebf
}

const isPrivateIpv4 = ([a = 0, b = 0]: number[]): boolean =>
  a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)

const isLocalNetworkHost = (host: string): boolean => {
  if (host === 'localhost' || host === '[::1]') return true
  const v4 = embeddedIpv4(host)
  if (v4) return isPrivateIpv4(v4)
  const first = firstHextet(host)
  return host.startsWith('[') && first >= 0xfc00 && first <= 0xfdff
}

const normaliseBaseUrl = (value: string): string | undefined => {
  if (value.includes('?') || value.includes('#')) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return undefined
  if (isLinkLocal(url.hostname)) return undefined
  if (url.protocol === 'http:' ? !isLocalNetworkHost(url.hostname) : url.protocol !== 'https:') return undefined
  return url.href.replace(/\/+$/, '')
}

export const connectionBaseUrlSchema = z
  .string()
  .trim()
  .max(CONNECTION_BASE_URL_MAX)
  .transform((value, ctx) => {
    const normalised = normaliseBaseUrl(value)
    if (normalised === undefined) {
      ctx.addIssue({ code: 'custom', message: 'invalid connection address' })
      return z.NEVER
    }
    return normalised
  })

export const connectionModelSchema = z.object({
  id: modelIdSchema,
  label: z.string().max(CONNECTION_MODEL_LABEL_MAX),
  context: z.number().int().positive().optional(),
  output: z.number().int().positive().optional(),
})

export type ConnectionModel = z.infer<typeof connectionModelSchema>

export const providerModelSchema = connectionModelSchema.pick({ id: true, label: true })

export type ProviderModel = z.infer<typeof providerModelSchema>

const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})

const tokenCount = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined)

export function readOpenAiModels(body: unknown, fallbackContext?: number): ConnectionModel[] {
  const { data } = fieldsOf(body)
  const models: ConnectionModel[] = []
  for (const row of Array.isArray(data) ? (data as unknown[]) : []) {
    const { id, context_length, max_model_len, meta } = fieldsOf(row)
    if (typeof id !== 'string') continue
    const context = tokenCount(context_length) ?? tokenCount(max_model_len) ?? tokenCount(fieldsOf(meta).n_ctx) ?? fallbackContext
    const parsed = connectionModelSchema.safeParse({ id, label: id, ...(context === undefined ? {} : { context }) })
    if (parsed.success && models.length < CONNECTION_MODELS_MAX) models.push(parsed.data)
  }
  return models
}

const GEMINI_EXCLUDED = /tts|image|audio|embedding|live|robotics|computer-use/

export function readAnthropicModels(rows: unknown): ConnectionModel[] {
  return (Array.isArray(rows) ? (rows as unknown[]) : []).flatMap((row) => {
    const { id, display_name: name } = fieldsOf(row)
    const parsed = connectionModelSchema.safeParse({ id, label: typeof name === 'string' ? name : id })
    return parsed.success ? [parsed.data] : []
  })
}

export function readGeminiModels(body: unknown): ConnectionModel[] {
  const { models: rows } = fieldsOf(body)
  return (Array.isArray(rows) ? (rows as unknown[]) : []).flatMap((row) => {
    const { name, displayName, inputTokenLimit, outputTokenLimit, supportedGenerationMethods: methods } = fieldsOf(row)
    if (typeof name !== 'string' || !Array.isArray(methods) || !methods.includes('generateContent')) return []
    const id = name.replace(/^models\//, '')
    if (!id.startsWith('gemini-') || GEMINI_EXCLUDED.test(id)) return []
    const context = tokenCount(inputTokenLimit)
    const output = tokenCount(outputTokenLimit)
    const parsed = connectionModelSchema.safeParse({
      id,
      label: typeof displayName === 'string' ? displayName : id,
      ...(context === undefined ? {} : { context }),
      ...(output === undefined ? {} : { output }),
    })
    return parsed.success ? [parsed.data] : []
  })
}

export const hubConnectionSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{8}$/),
  kind: z.enum(CONNECTION_KINDS),
  label: connectionLabelSchema,
  context: connectionContextSchema.optional(),
})

export type HubConnection = z.infer<typeof hubConnectionSchema>

export const accountApiSchema = z.object({
  kind: z.string(),
  models: z.array(connectionModelSchema).max(CONNECTION_MODELS_MAX),
  error: z.string().optional(),
  hub: z.literal(true).optional(),
})

export type AccountApi = z.infer<typeof accountApiSchema>
