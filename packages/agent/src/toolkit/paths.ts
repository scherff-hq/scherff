import { join } from 'node:path'

const toolkitDir = (scherffHome: string): string => join(scherffHome, 'toolkit')

export const manifestPath = (scherffHome: string): string => join(toolkitDir(scherffHome), 'manifest.json')

export const credentialPath = (scherffHome: string): string => join(toolkitDir(scherffHome), 'credential')

export const stdioSpecPath = (scherffHome: string, name: string): string => join(toolkitDir(scherffHome), 'stdio', `${name}.json`)

export const stdioEnvPath = (scherffHome: string, name: string): string => join(toolkitDir(scherffHome), 'env', name)

const ENTRY_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

export function assertEntryName(name: string): string {
  if (!ENTRY_NAME.test(name)) throw new Error(`invalid toolkit entry name: ${name}`)
  return name
}
