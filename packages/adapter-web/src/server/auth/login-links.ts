import type { AdapterKv } from '@scherff/sdk'
import { createOneTime, issueOneTime } from './one-time'
import type { OneTime } from './one-time'

const LINKS_FILE = 'login-links'
const USED_PREFIX = 'login-used:'

export function issueLoginLink(dataDir: string, publicOrigin: string, basePath = '/', now = Date.now()): string {
  return `${publicOrigin}${basePath}login?t=${issueOneTime(dataDir, LINKS_FILE, now).token}`
}

export type LoginLinks = OneTime

export function createLoginLinks(kv: AdapterKv, dataDir: string, now: () => number = Date.now): LoginLinks {
  return createOneTime(kv, dataDir, LINKS_FILE, USED_PREFIX, now)
}
