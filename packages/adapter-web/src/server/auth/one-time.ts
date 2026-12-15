import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AdapterKv } from '@scherff/sdk'
import { writePrivate } from './files'

const ONE_TIME_TTL_MS = 10 * 60_000

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function readLines(dataDir: string, fileName: string): { hash: string; expires: number }[] {
  const file = join(dataDir, fileName)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line) => {
      const [hash, expires] = line.split(' ')
      return hash !== undefined && /^[0-9a-f]{64}$/.test(hash) && Number.isFinite(Number(expires)) ? [{ hash, expires: Number(expires) }] : []
    })
}

export function issueOneTime(dataDir: string, fileName: string, now = Date.now()): { token: string; expires: number } {
  const token = randomBytes(32).toString('base64url')
  const expires = now + ONE_TIME_TTL_MS
  const kept = readLines(dataDir, fileName).filter((line) => line.expires > now)
  const lines = [...kept, { hash: sha256(token), expires }]
  writePrivate(join(dataDir, fileName), lines.map((line) => `${line.hash} ${String(line.expires)}\n`).join(''))
  return { token, expires }
}

export interface OneTime {
  redeem(token: string): Promise<boolean>
}

export function createOneTime(kv: AdapterKv, dataDir: string, fileName: string, usedPrefix: string, now: () => number = Date.now): OneTime {
  let chain: Promise<unknown> = Promise.resolve()

  async function redeemOnce(token: string): Promise<boolean> {
    if (!TOKEN_SHAPE.test(token)) return false
    const time = now()
    const hash = sha256(token)
    const line = readLines(dataDir, fileName).find((entry) => entry.hash === hash)
    if (line === undefined || line.expires <= time) return false
    if ((await kv.get(`${usedPrefix}${hash}`)) !== undefined) return false
    await kv.put(`${usedPrefix}${hash}`, { expires: line.expires })
    for (const used of await kv.list(usedPrefix)) {
      const expires = (used.value as { expires?: unknown } | undefined)?.expires
      if (typeof expires === 'number' && expires <= time) await kv.delete(used.key)
    }
    return true
  }

  return {
    redeem(token) {
      const result = chain.then(() => redeemOnce(token))
      chain = result.catch(() => false)
      return result
    },
  }
}
