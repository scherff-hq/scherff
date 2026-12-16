import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const HOOK_TOKEN_FILE = 'hook-token'

function readToken(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}

export function hookToken(home: string): string {
  const path = join(home, HOOK_TOKEN_FILE)
  const existing = readToken(path)
  if (existing !== undefined) return existing
  mkdirSync(home, { recursive: true, mode: 0o700 })
  try {
    writeFileSync(path, `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', ''), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const created = readToken(path)
  if (created === undefined) throw new Error(`could not read ${path}`)
  return created
}
