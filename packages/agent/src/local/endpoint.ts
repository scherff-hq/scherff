import { join } from 'node:path'
import { t } from '../i18n/t'

export const SOCKET_PATH_MAX_BYTES = 104

export const HOOK_TOKEN_HEADER = 'x-scherff-hook'

export interface LocalEndpoint {
  socketPath: string
  bridgeUrl: string
  hookUrl: string
  healthUrl: string
}

export function localEndpoint(dir: string): LocalEndpoint {
  const socketPath = join(dir, 'daemon.sock')
  const length = Buffer.byteLength(socketPath)
  if (length >= SOCKET_PATH_MAX_BYTES) throw new Error(t('endpoint.socketPathTooLong', { path: socketPath, length, max: SOCKET_PATH_MAX_BYTES - 1 }))
  return {
    socketPath,
    bridgeUrl: `ws+unix://${socketPath}:/bridge`,
    hookUrl: 'http://localhost/hook',
    healthUrl: 'http://localhost/health',
  }
}
