import { readFile } from 'node:fs/promises'
import type { Exec } from '../util/exec'

const LINUX_BOOT_ID = '/proc/sys/kernel/random/boot_id'

export async function bootId(platform: NodeJS.Platform, exec: Exec): Promise<string | undefined> {
  if (platform === 'linux') return (await readFile(LINUX_BOOT_ID, 'utf8')).trim() || undefined
  if (platform !== 'darwin') return undefined
  const found = await exec(['/usr/sbin/sysctl', '-n', 'kern.bootsessionuuid'])
  return found.code === 0 ? found.out.trim() || undefined : undefined
}
