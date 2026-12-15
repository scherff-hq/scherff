import { homedir } from 'node:os'
import { join } from 'node:path'

export function hubHome(env: Record<string, string | undefined> = process.env): string {
  const override = env.SCHERFF_HUB_DIR
  return override !== undefined && override !== '' ? override : join(homedir(), '.scherff-hub')
}
