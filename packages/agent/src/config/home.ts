import { homedir } from 'node:os'
import { join } from 'node:path'

export function scherffHome(env: Record<string, string | undefined> = process.env): string {
  const override = env.SCHERFF_DIR
  return override !== undefined && override !== '' ? override : join(homedir(), '.scherff')
}
