import { chmodSync, existsSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function writeFileAtomic(link: string, data: string, mode = 0o600): void {
  const path = existsSync(link) ? realpathSync(link) : link
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${String(process.pid)}.tmp`
  writeFileSync(tmp, data, { mode })
  chmodSync(tmp, mode)
  renameSync(tmp, path)
}
