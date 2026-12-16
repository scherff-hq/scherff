export const PROTOCOL_VERSION = 4

export type ProtocolCheck = { ok: true } | { ok: false; reason: 'older' | 'newer' }

export function checkProtocol(remote: number): ProtocolCheck {
  if (remote === PROTOCOL_VERSION) return { ok: true }
  return { ok: false, reason: remote < PROTOCOL_VERSION ? 'older' : 'newer' }
}
