import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writePrivate } from './files'

export const PASSWORD_MIN_LENGTH = 12
const PASSWORD_MAX_LENGTH = 1024

const PASSWORD_FILE = 'password'
const GENERATION_FILE = 'auth-generation'

export function readGeneration(dataDir: string, fileName = GENERATION_FILE): number {
  const file = join(dataDir, fileName)
  if (!existsSync(file)) return 0
  const value = Number(readFileSync(file, 'utf8').trim())
  return Number.isInteger(value) && value >= 0 ? value : 0
}

export function revokeAllSessions(dataDir: string): void {
  writePrivate(join(dataDir, GENERATION_FILE), String(readGeneration(dataDir) + 1))
}

export async function setPassword(dataDir: string, plain: string): Promise<void> {
  if (Array.from(plain).length < PASSWORD_MIN_LENGTH) throw new Error(`The password must have at least ${String(PASSWORD_MIN_LENGTH)} characters`)
  if (plain.length > PASSWORD_MAX_LENGTH) throw new Error(`The password must have at most ${String(PASSWORD_MAX_LENGTH)} characters`)
  const hash = await Bun.password.hash(plain, { algorithm: 'argon2id' })
  writePrivate(join(dataDir, PASSWORD_FILE), hash)
  revokeAllSessions(dataDir)
}

export async function verifyPassword(dataDir: string, plain: string): Promise<boolean> {
  const file = join(dataDir, PASSWORD_FILE)
  if (!existsSync(file) || plain === '' || plain.length > PASSWORD_MAX_LENGTH) return false
  try {
    return await Bun.password.verify(plain, readFileSync(file, 'utf8').trim())
  } catch {
    return false
  }
}
