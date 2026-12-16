import { expect, test } from 'bun:test'
import { applyEvent, listTime } from '@scherff/client'
import type { Message } from '@scherff/sdk/browser'
import { tokens } from '../../src/theme/tokens'
import { act, conversation, message, must, rig, rowOf, ulid, within } from './support'

const OPENED = Date.UTC(2026, 0, 5, 9, 0)
const LAST = Date.UTC(2026, 2, 7, 15, 30)
const now = Date.now()

const row = (messages: Message[], locale: 'en' | 'tr' = 'en') => {
  const r = rig({ locale, conversations: [conversation(1, { updatedAt: OPENED })], boot: { lastMessages: messages } })
  return must(rowOf(r, 1))
}

const own = (extra: Partial<Message> = {}): Message => message(5, ulid(1), { author: { kind: 'user' }, createdAt: LAST, ...extra })

test('the time is the last message time and not the opened time', () => {
  const shown = within(row([message(5, ulid(1), { createdAt: LAST })]), 'time')?.textContent
  expect(shown).toBe(listTime('en', LAST, now).toString())
  expect(shown).not.toBe(listTime('en', OPENED, now).toString())
})

test('a conversation without messages shows the opened time', () => {
  const r = row([])
  expect(within(r, 'time')?.textContent).toBe(listTime('en', OPENED, now).toString())
  expect(within(r, 'tick')).toBeNull()
  expect(within(r, 'own')).toBeNull()
})

test('an own last message shows the saved tick before delivery and the delivered tick after', () => {
  const stored = row([own({ delivery: 'stored' })])
  expect(within(stored, 'tick')?.getAttribute('data-state')).toBe('stored')
  expect(within(stored, 'own')?.textContent).toBe('You: ')
  const delivered = row([own({ delivery: 'delivered' })])
  expect(within(delivered, 'tick')?.getAttribute('data-state')).toBe('delivered')
})

test('an own last message without a delivery state shows no tick but still says it is yours', () => {
  const r = row([own()])
  expect(within(r, 'tick')).toBeNull()
  expect(within(r, 'own')).not.toBeNull()
})

test('a last message from the session shows no tick and no own marker', () => {
  const r = row([message(5, ulid(1), { createdAt: LAST, delivery: 'delivered' })])
  expect(within(r, 'tick')).toBeNull()
  expect(within(r, 'own')).toBeNull()
})

test('the own marker is in Turkish when the locale is Turkish', () => {
  expect(within(row([own({ delivery: 'stored' })], 'tr'), 'own')?.textContent).toBe('Sen: ')
})

test('the tick label in the row is short in both languages', () => {
  expect(within(row([own({ delivery: 'stored' })]), 'tick')?.getAttribute('aria-label')).toBe('Saved')
  expect(within(row([own({ delivery: 'delivered' })]), 'tick')?.getAttribute('aria-label')).toBe('Delivered')
  expect(within(row([own({ delivery: 'stored' })], 'tr'), 'tick')?.getAttribute('aria-label')).toBe('Kaydedildi')
  expect(within(row([own({ delivery: 'delivered' })], 'tr'), 'tick')?.getAttribute('aria-label')).toBe('İletildi')
})

test('a delivery update redraws the row with the double tick and a deletion removes the tick and the own marker', () => {
  const r = rig({ conversations: [conversation(1, { updatedAt: OPENED })], boot: { lastMessages: [own({ delivery: 'stored' })] } })
  expect(within(rowOf(r, 1), 'tick')?.getAttribute('data-state')).toBe('stored')
  act(() => {
    applyEvent(r.state, { type: 'message.updated', seq: 1, at: 1, message: own({ delivery: 'delivered' }) })
  })
  expect(within(rowOf(r, 1), 'tick')?.getAttribute('data-state')).toBe('delivered')
  act(() => {
    applyEvent(r.state, { type: 'message.deleted', seq: 2, at: 2, conversationId: ulid(1), id: ulid(5) })
  })
  expect(within(rowOf(r, 1), 'tick')).toBeNull()
  expect(within(rowOf(r, 1), 'own')).toBeNull()
})

const stroke = (root: Element | null): string | null | undefined => root?.querySelector('path')?.getAttribute('stroke')

test('the row shows a single grey tick, a double grey tick and a double accent tick for saved, delivered and read', () => {
  const stored = within(row([own({ delivery: 'stored' })]), 'tick')
  const delivered = within(row([own({ delivery: 'delivered' })]), 'tick')
  const read = within(row([own({ delivery: 'read' })]), 'tick')
  expect(read?.getAttribute('data-state')).toBe('read')
  expect(stroke(stored)).toBe(tokens.color.dim)
  expect(stroke(delivered)).toBe(tokens.color.dim)
  expect(stroke(read)).toBe(tokens.color.accent)
  expect(delivered?.getAttribute('data-state')).toBe('delivered')
  expect(stored?.getAttribute('data-state')).toBe('stored')
})

test('the read label in the row is short in both languages', () => {
  expect(within(row([own({ delivery: 'read' })]), 'tick')?.getAttribute('aria-label')).toBe('Read')
  expect(within(row([own({ delivery: 'read' })], 'tr'), 'tick')?.getAttribute('aria-label')).toBe('Okundu')
})

test('a read update recolours the row tick live and an unknown future state shows as delivered', () => {
  const r = rig({ conversations: [conversation(1, { updatedAt: OPENED })], boot: { lastMessages: [own({ delivery: 'delivered' })] } })
  expect(stroke(within(rowOf(r, 1), 'tick'))).toBe(tokens.color.dim)
  act(() => {
    applyEvent(r.state, { type: 'message.updated', seq: 1, at: 1, message: own({ delivery: 'read' }) })
  })
  expect(within(rowOf(r, 1), 'tick')?.getAttribute('data-state')).toBe('read')
  expect(stroke(within(rowOf(r, 1), 'tick'))).toBe(tokens.color.accent)
  act(() => {
    applyEvent(r.state, { type: 'message.updated', seq: 2, at: 2, message: own({ delivery: 'seen' as Message['delivery'] }) })
  })
  expect(within(rowOf(r, 1), 'tick')?.getAttribute('data-state')).toBe('delivered')
})
