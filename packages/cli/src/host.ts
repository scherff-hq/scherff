import type { HubState } from '@scherff/agent'
import type { Platform } from './service'

interface Io {
  out(line: string): void
  err(line: string): void
}

export interface Host {
  env: Record<string, string | undefined>
  platform: string
  home: string
  uid: number
  root: string
  bun: string
  io: Io
  run(argv: string[], quiet: boolean): number
  which(name: string): string | null
  hubState(socketPath: string): Promise<HubState | undefined>
}

export function supportedPlatform(host: Host): Platform | undefined {
  if (host.platform === 'darwin' || host.platform === 'linux') return host.platform
  host.io.err(
    host.platform === 'win32'
      ? 'Windows is not supported. Install WSL2 and run this inside a Linux shell.'
      : `${host.platform} is not supported; use macOS or Linux.`,
  )
  return undefined
}
