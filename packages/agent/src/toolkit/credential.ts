import { existsSync, readFileSync } from 'node:fs'
import { credentialPath } from './paths'

export function readCredential(scherffHome: string): string | undefined {
  const file = credentialPath(scherffHome)
  if (!existsSync(file)) return undefined
  const token = readFileSync(file, 'utf8').trim()
  return token === '' ? undefined : token
}

export function authorizationHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}

export function headerJson(scherffHome: string): string {
  const token = readCredential(scherffHome)
  if (token === undefined) throw new Error(`no toolkit credential at ${credentialPath(scherffHome)}; the machine has not received one from the hub yet`)
  return JSON.stringify(authorizationHeaders(token))
}
