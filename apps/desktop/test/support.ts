import type { KeyValue } from '@scherff/ui'
import type { Secrets } from '../src/credentials'

export function memoryStore(): KeyValue {
  const data = new Map<string, string>()
  return {
    get: (key) => Promise.resolve(data.get(key) ?? null),
    set: (key, value) => Promise.resolve(void data.set(key, value)),
    remove: (key) => Promise.resolve(void data.delete(key)),
    keys: () => Promise.resolve([...data.keys()]),
  }
}

export function urlOf(input: string | URL | Request): string {
  return input instanceof Request ? input.url : input.toString()
}

export function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
}

export function memorySecrets(): Secrets & { dump(): string } {
  const data = new Map<string, string>()
  return {
    get: (key) => Promise.resolve(data.get(key) ?? null),
    set: (key, value) => Promise.resolve(void data.set(key, value)),
    remove: (key) => Promise.resolve(void data.delete(key)),
    dump: () => JSON.stringify([...data.entries()]),
  }
}

export async function storedText(store: KeyValue): Promise<string> {
  const entries = await Promise.all((await store.keys()).map(async (key) => [key, await store.get(key)]))
  return JSON.stringify(entries)
}
