const DEFAULT_MAX = 5000

export const SKIP_SIGNATURE = 'skip_thought_signature_validator'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function signatureExtra(signature: string): Record<string, unknown> {
  return { extra_content: { google: { thought_signature: signature } } }
}

export function signatureOf(call: unknown): string | undefined {
  const extra = isRecord(call) ? call.extra_content : undefined
  const google = isRecord(extra) ? extra.google : undefined
  const signature = isRecord(google) ? google.thought_signature : undefined
  return typeof signature === 'string' && signature !== '' ? signature : undefined
}

export type Signatures = Pick<SignatureStore, 'get' | 'set'>

export class SignatureStore {
  private readonly entries = new Map<string, string>()

  constructor(private readonly max = DEFAULT_MAX) {}

  set(id: string, signature: string): void {
    this.entries.delete(id)
    this.entries.set(id, signature)
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.max) break
      this.entries.delete(oldest)
    }
  }

  get(id: string): string | undefined {
    return this.entries.get(id)
  }
}
