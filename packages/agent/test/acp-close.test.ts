import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AcpConnection } from '../src/acp/rpc'
import { spawnChild } from '../src/acp/spawn'
import { pidAlive, trackSpawns, waitUntil } from './support/acp'
import { cleanupDirs, shortDir } from './support/sessions'

describe('closing a wrapper whose grandchild keeps the pipes open', () => {
  test('close ends once the wrapper exits and the sleeper is not waited for', async () => {
    const dir = shortDir()
    const pidFile = join(dir, 'sleeper.pid')
    const spawns = trackSpawns(spawnChild)
    const child = spawns.spawn(['sh', '-c', `sleep 30 & echo $! > ${pidFile}; wait`], {})
    const conn = new AcpConnection(child, { killMs: 300, drainMs: 100, maxLineLength: 1_000_000 })
    let sleeper = 0
    try {
      await waitUntil(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== '')
      sleeper = Number(readFileSync(pidFile, 'utf8').trim())
      const closed = await Promise.race([conn.close().then(() => 'closed'), Bun.sleep(3000).then(() => 'hung')])
      expect(closed).toBe('closed')
      expect(await conn.exited).toMatchObject({ code: expect.any(Number) as number })
      expect(await Promise.race([conn.request('x', {}, null).catch(() => 'rejected'), Bun.sleep(1000).then(() => 'hung')])).toBe('rejected')
    } finally {
      if (sleeper > 0 && pidAlive(sleeper)) process.kill(sleeper, 'SIGKILL')
      cleanupDirs()
    }
  })
})
