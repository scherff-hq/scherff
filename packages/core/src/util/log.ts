import { appendFileSync } from 'node:fs'

const BEARER = /\b(bearer\s+)[^\s"']+/gi
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^:/@\s]*):[^@\s]+@/gi
const WEB_TOKEN = /\b(https?:\/\/)[^:/@\s]+@/gi

export function maskSecrets(text: string): string {
  return text.replace(BEARER, '$1***').replace(URL_PASSWORD, '$1:***@').replace(WEB_TOKEN, '$1***@')
}

function describe(value: unknown): string {
  if (value instanceof Error) return value.stack ?? value.message
  if (typeof value === 'string') return value
  try {
    const json = JSON.stringify(value) as string | undefined
    return json ?? String(value)
  } catch {
    return String(value)
  }
}

export function fileLog(path: string): (scope: string) => (e: unknown) => void {
  return (scope) => (e) => {
    const line = `${new Date().toISOString()} ${scope} ${maskSecrets(describe(e))}\n`
    try {
      appendFileSync(path, line, { mode: 0o600 })
    } catch {
      return
    }
  }
}
