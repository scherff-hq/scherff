import { createSign } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import type { AdapterLogEntry } from '@scherff/sdk'
import { z } from 'zod'

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token'
const SEND_BASE = 'https://fcm.googleapis.com/v1/projects'
const ASSERTION_TTL_SECONDS = 3600
const REFRESH_EARLY_MS = 60_000
const MESSAGE_TTL = '3600s'
const REQUEST_TIMEOUT_MS = 15_000
const TOKEN_FIELD = 'message.token'

const accountSchema = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
  token_uri: z.url().optional(),
})

const accessSchema = z.object({ access_token: z.string().min(1), expires_in: z.number() })

export interface PushMessage {
  data: Record<string, string>
  priority: 'high' | 'normal'
}

export type SendResult = 'sent' | 'invalid' | 'failed'

export interface FcmSender {
  send(token: string, message: PushMessage): Promise<SendResult>
}

export interface FcmDeps {
  file: string
  fetch?: typeof fetch
  now?: () => number
  log: (entry: AdapterLogEntry) => void
}

type Account = z.output<typeof accountSchema>

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

function assertion(account: Account, audience: string, seconds: number): string {
  const body = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: account.client_email,
    scope: SCOPE,
    aud: audience,
    iat: seconds,
    exp: seconds + ASSERTION_TTL_SECONDS,
  })}`
  return `${body}.${createSign('RSA-SHA256').update(body).sign(account.private_key, 'base64url')}`
}

interface ErrorDetail {
  errorCode?: unknown
  fieldViolations?: { field?: unknown }[]
}

function rejectsToken(body: unknown): boolean {
  const error = (body as { error?: { status?: unknown; details?: ErrorDetail[] } } | undefined)?.error
  const details = Array.isArray(error?.details) ? error.details : []
  if (details.some((detail) => detail.errorCode === 'UNREGISTERED')) return true
  if (error?.status !== 'INVALID_ARGUMENT') return false
  return details.some((detail) => Array.isArray(detail.fieldViolations) && detail.fieldViolations.some((violation) => violation.field === TOKEN_FIELD))
}

function createAccountReader(deps: FcmDeps): () => Promise<Account | undefined> {
  const state = { account: undefined as Account | undefined, failed: undefined as string | undefined }
  return async () => {
    if (state.account !== undefined) return state.account
    const stamp = await stat(deps.file).then(
      (info) => `${String(info.mtimeMs)}:${String(info.size)}`,
      () => 'missing',
    )
    if (stamp === state.failed) return undefined
    try {
      state.account = accountSchema.parse(JSON.parse(await readFile(deps.file, 'utf8')))
      state.failed = undefined
      return state.account
    } catch {
      state.failed = stamp
      deps.log({ level: 'error', message: 'push service account unreadable' })
      return undefined
    }
  }
}

interface Credentials {
  account(): Promise<Account | undefined>
  access(): Promise<string | undefined>
  reset(): void
}

function createCredentials(deps: FcmDeps, fetcher: typeof fetch, now: () => number): Credentials {
  const account = createAccountReader(deps)
  const state = {
    access: undefined as { value: string; until: number } | undefined,
    pending: undefined as Promise<string | undefined> | undefined,
  }

  async function fetchAccess(): Promise<string | undefined> {
    const found = await account()
    if (found === undefined) return undefined
    const audience = found.token_uri ?? DEFAULT_TOKEN_URI
    try {
      const response = await fetcher(audience, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: assertion(found, audience, Math.floor(now() / 1000)),
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) {
        deps.log({ level: 'error', message: 'push access token refused', data: { status: response.status } })
        return undefined
      }
      const parsed = accessSchema.parse(await response.json())
      state.access = { value: parsed.access_token, until: now() + parsed.expires_in * 1000 - REFRESH_EARLY_MS }
      return parsed.access_token
    } catch (error) {
      deps.log({ level: 'error', message: 'push access token failed', data: { error: error instanceof Error ? error.name : 'error' } })
      return undefined
    }
  }

  return {
    account,
    access() {
      if (state.access !== undefined && state.access.until > now()) return Promise.resolve(state.access.value)
      state.pending ??= fetchAccess().finally(() => {
        state.pending = undefined
      })
      return state.pending
    },
    reset() {
      state.access = undefined
    },
  }
}

export function createFcmSender(deps: FcmDeps): FcmSender {
  const fetcher = deps.fetch ?? fetch
  const credentials = createCredentials(deps, fetcher, deps.now ?? Date.now)

  async function post(token: string, message: PushMessage, bearer: string, project: string): Promise<Response> {
    return fetcher(`${SEND_BASE}/${project}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token, data: message.data, android: { priority: message.priority, ttl: MESSAGE_TTL } } }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  }

  async function attempt(token: string, message: PushMessage, retry: boolean): Promise<SendResult> {
    const found = await credentials.account()
    const bearer = found === undefined ? undefined : await credentials.access()
    if (bearer === undefined || found === undefined) return 'failed'
    try {
      const response = await post(token, message, bearer, found.project_id)
      if (response.ok) return 'sent'
      if (response.status === 401 && retry) {
        credentials.reset()
        return await attempt(token, message, false)
      }
      const body = (await response.json().catch(() => undefined)) as unknown
      if (rejectsToken(body)) return 'invalid'
      deps.log({ level: 'warn', message: 'push send failed', data: { status: response.status } })
      return 'failed'
    } catch (error) {
      deps.log({ level: 'warn', message: 'push send failed', data: { error: error instanceof Error ? error.name : 'error' } })
      return 'failed'
    }
  }

  return { send: (token, message) => attempt(token, message, true) }
}
