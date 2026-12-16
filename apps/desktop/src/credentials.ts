import type { KeyValue } from '@scherff/ui'

export interface Credentials {
  origin: string
  token: string
}

export interface Secrets {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

const ORIGIN_KEY = 'hub-origin'
const LEGACY_KEY = 'hub'
const TOKEN_KEY = 'device-token'
const UI_PREFIX = 'ui.'
const TOKEN = /^[A-Za-z0-9_-]{43}$/

async function legacyCredentials(store: KeyValue): Promise<Credentials | undefined> {
  const raw = await store.get(LEGACY_KEY)
  if (raw === null) return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<Credentials>
    return typeof parsed.origin === 'string' && typeof parsed.token === 'string' && TOKEN.test(parsed.token)
      ? { origin: parsed.origin, token: parsed.token }
      : undefined
  } catch {
    return undefined
  }
}

export async function saveCredentials(store: KeyValue, secrets: Secrets, credentials: Credentials): Promise<void> {
  await secrets.set(TOKEN_KEY, credentials.token)
  await store.set(ORIGIN_KEY, credentials.origin)
}

export async function clearCredentials(store: KeyValue, secrets: Secrets): Promise<void> {
  await secrets.remove(TOKEN_KEY)
  await store.remove(ORIGIN_KEY)
  await store.remove(LEGACY_KEY)
}

export async function loadCredentials(store: KeyValue, secrets: Secrets): Promise<Credentials | undefined> {
  const legacy = await legacyCredentials(store)
  if (legacy !== undefined) {
    await saveCredentials(store, secrets, legacy)
    await store.remove(LEGACY_KEY)
    return legacy
  }
  const [origin, token] = await Promise.all([store.get(ORIGIN_KEY), secrets.get(TOKEN_KEY)])
  return origin !== null && token !== null && TOKEN.test(token) ? { origin, token } : undefined
}

export function uiStorage(store: KeyValue): KeyValue {
  return {
    get: (key) => store.get(`${UI_PREFIX}${key}`),
    set: (key, value) => store.set(`${UI_PREFIX}${key}`, value),
    remove: (key) => store.remove(`${UI_PREFIX}${key}`),
    keys: async () => (await store.keys()).filter((key) => key.startsWith(UI_PREFIX)).map((key) => key.slice(UI_PREFIX.length)),
  }
}
