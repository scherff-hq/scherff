import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'

export interface BinaryLookup {
  userHome: string
  sessionPath?: string | undefined
  envPath?: string | undefined
}

export function findBinary(name: string, options: BinaryLookup): string | undefined {
  const dirs = [options.sessionPath, options.envPath ?? process.env.PATH]
    .flatMap((list) => (list ?? '').split(delimiter))
    .concat(join(options.userHome, '.local', 'bin'))
    .filter(isAbsolute)
  for (const dir of dirs) {
    const path = join(dir, name)
    try {
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return path
    } catch {
      continue
    }
  }
  return undefined
}
