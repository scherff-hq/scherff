import { dayKey, dayLabel, groupFlags, previewOf, ui } from '@scherff/client'
import type { GroupFlags, Outgoing } from '@scherff/client'
import type { Locale, Message } from '@scherff/sdk/browser'

export type Row =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'message'; key: string; message: Message; flags: GroupFlags; quote: string | undefined; fresh: boolean }
  | { kind: 'pending'; key: string; item: Outgoing; message: Message; flags: GroupFlags }

function quoteOf(message: Message, byId: Map<string, Message>, locale: Locale): string | undefined {
  if (message.replyTo === undefined) return undefined
  const target = byId.get(message.replyTo)
  return target === undefined ? ui('chat.quote_missing') : previewOf(target, locale)
}

function pendingMessage(item: Outgoing): Message {
  return {
    id: `pending-${String(item.key)}`,
    conversationId: item.conversationId,
    author: { kind: 'user' },
    blocks: [{ type: 'markdown', text: item.text }],
    actions: [],
    notify: false,
    createdAt: item.createdAt,
  }
}

export function buildRows(
  list: Message[],
  pending: Outgoing[],
  locale: Locale,
  now: number,
  after?: string,
  settledKey: (id: string) => number | undefined = () => undefined,
): Row[] {
  const byId = new Map(list.map((message) => [message.id, message]))
  const rows: Row[] = []
  const seen = new Map<string, number>()
  let lastDay = ''
  list.forEach((message, at) => {
    const day = dayKey(message.createdAt)
    if (day !== lastDay) {
      lastDay = day
      const times = seen.get(day) ?? 0
      seen.set(day, times + 1)
      rows.push({ kind: 'day', key: times === 0 ? `d-${day}` : `d-${day}-${String(times)}`, label: dayLabel(locale, message.createdAt, now) })
    }
    const settled = settledKey(message.id)
    rows.push({
      kind: 'message',
      key: settled === undefined ? `m-${message.id}` : `p-${String(settled)}`,
      message,
      flags: groupFlags(list, at),
      quote: quoteOf(message, byId, locale),
      fresh: settled === undefined && after !== undefined && message.id > after,
    })
  })
  pending.forEach((item, at) => {
    rows.push({
      kind: 'pending',
      key: `p-${String(item.key)}`,
      item,
      message: pendingMessage(item),
      flags: { first: at === 0, last: at === pending.length - 1 },
    })
  })
  return rows
}
