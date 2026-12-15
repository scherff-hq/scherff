import { basename, extname } from 'node:path'

export const FILE_NAME_MAX = 80

export function safeFileName(name: string): string {
  const clean = basename(name)
    .replace(/[^\p{L}\p{N}._-]+/gu, '_')
    .replace(/^\.+/, '')
  const ext = extname(clean)
  const stem = clean.slice(0, clean.length - ext.length).slice(0, FILE_NAME_MAX - ext.length)
  return `${stem || 'file'}${ext.slice(0, 10)}`
}

export function inboxName(name: string, now: Date, rand: string): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `${stamp}-${rand}-${safeFileName(name)}`
}

export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

export const fromBase64 = (data: string): Uint8Array => new Uint8Array(Buffer.from(data, 'base64'))
