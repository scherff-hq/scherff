import { TOOLKIT_ID_MAX } from './limits'

export const TOOLKIT_ID = /^[a-z0-9][a-z0-9-]*$/
export const TOOLKIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
export const TOOLKIT_HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*$/
export const TOOLKIT_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export const PLUGIN_PART_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const FALLBACK_ID = 'server'
const SUFFIX_ROOM = 4

export function toolkitIdFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, TOOLKIT_ID_MAX - SUFFIX_ROOM) || FALLBACK_ID
  let id = base
  for (let i = 2; taken.has(id); i++) id = `${base}-${String(i)}`
  return id
}
