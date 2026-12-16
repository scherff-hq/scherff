import { chmodSync, renameSync, writeFileSync } from 'node:fs'

export function writePrivate(path: string, text: string): void {
  const temporary = `${path}.tmp`
  writeFileSync(temporary, text, { mode: 0o600 })
  chmodSync(temporary, 0o600)
  renameSync(temporary, path)
}
