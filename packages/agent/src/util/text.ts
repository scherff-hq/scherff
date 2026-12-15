export function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value
}

const BEARER = /\b(bearer\s+)[^\s"']+/gi
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^:/@\s]*):[^@\s]+@/gi
const WEB_TOKEN = /\b(https?:\/\/)[^:/@\s]+@/gi

export function maskSecrets(text: string): string {
  return text.replace(BEARER, '$1***').replace(URL_PASSWORD, '$1:***@').replace(WEB_TOKEN, '$1***@')
}
