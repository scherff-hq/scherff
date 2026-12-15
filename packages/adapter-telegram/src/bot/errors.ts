export type TelegramErrorKind = 'topic_gone' | 'message_gone' | 'not_modified' | 'undeletable' | 'too_many' | 'other'

export interface TelegramErrorInit {
  method: string
  status: number
  description: string
  retryAfter?: number
}

const TOKEN_PATTERN = /\d{5,}:[A-Za-z0-9_-]{30,}/g

export function maskToken(text: string, token?: string): string {
  const literal = token === undefined || token.length === 0 ? text : text.split(token).join('<token>')
  return literal.replace(TOKEN_PATTERN, '<token>')
}

const BAD_REQUEST_KINDS: [RegExp, TelegramErrorKind][] = [
  [/not.modified/i, 'not_modified'],
  [/message thread not found|topic_id_invalid|topic_deleted|thread not found/i, 'topic_gone'],
  [/message to edit not found/i, 'message_gone'],
  [/message to delete not found|message can't be deleted/i, 'undeletable'],
]

export function classify(status: number, description: string): TelegramErrorKind {
  if (status === 429) return 'too_many'
  if (status !== 400) return 'other'
  return BAD_REQUEST_KINDS.find(([pattern]) => pattern.test(description))?.[1] ?? 'other'
}

export class TelegramError extends Error {
  readonly kind: TelegramErrorKind
  readonly method: string
  readonly status: number
  readonly description: string
  readonly retryAfter: number | undefined

  constructor(init: TelegramErrorInit, token?: string) {
    const description = maskToken(init.description, token)
    super(`Telegram ${init.method} failed (${String(init.status)}): ${description}`)
    this.name = 'TelegramError'
    this.kind = classify(init.status, description)
    this.method = init.method
    this.status = init.status
    this.description = description
    this.retryAfter = init.retryAfter
  }
}
