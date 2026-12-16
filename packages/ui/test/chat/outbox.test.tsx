import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import type { Message } from '@scherff/sdk/browser'
import { en } from '@scherff/client'
import { act, chatRig, CONV, flush, message, ulid } from './support'

function run(count: number, from = 1): Message[] {
  return Array.from({ length: count }, (_, i) => message(from + i, ulid(CONV), { createdAt: Date.UTC(2026, 11, 1, 8, 0, from + i) }))
}

const echo = (n: number, text: string): Message => message(n, ulid(CONV), { author: { kind: 'user' }, blocks: [{ type: 'markdown', text }] })

type Rig = ReturnType<typeof chatRig>
const pendings = (rig: Rig): HTMLElement[] => rig.view.queryAllByTestId('message').filter((node) => node.getAttribute('data-id')?.startsWith('pending-'))
const byId = (rig: Rig, n: number): HTMLElement | undefined => rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id') === ulid(n))
const press = (node: Element | null): void => {
  if (node === null) throw new Error('missing')
  act(() => {
    fireEvent.click(node)
  })
}

test('a refused or failed send leaves a failed bubble with the text and a retry that sends it again', async () => {
  const rig = chatRig({ history: { 1: run(1) } })
  await rig.open(CONV)
  rig.result.value = { ok: false, code: 'awaiting_answer' }
  rig.result.status = 200
  rig.send('keep me')
  await flush()
  expect(rig.toasts.length).toBe(1)
  const failed = pendings(rig)[0]
  expect(failed?.getAttribute('data-state')).toBe('failed')
  expect(failed?.textContent).toContain('keep me')
  expect(failed?.textContent).toContain(en['chat.not_sent'])
  rig.fake.on('POST', 'intent', () => ({ status: 500, body: { code: 'bad_request' } }))
  press(pendings(rig)[0]?.querySelector('[data-testid="retry"]') ?? null)
  await flush()
  expect(rig.toasts[1]).toBe(en['chat.send_failed'])
  expect(pendings(rig).length).toBe(1)
  rig.fake.on('POST', 'intent', () => ({ body: { ok: true, messageId: ulid(9) } }))
  press(pendings(rig)[0]?.querySelector('[data-testid="retry"]') ?? null)
  await flush()
  expect(pendings(rig)[0]?.getAttribute('data-state')).toBe('sending')
  expect(rig.intents().filter((call) => (call.body as { text?: string }).text === 'keep me').length).toBe(3)
})

test('the server echo replaces the pending bubble whether it arrives before or after the answer', async () => {
  const rig = chatRig({ history: { 1: run(1) } })
  await rig.open(CONV)
  rig.fake.on('POST', 'intent', () => ({ body: { ok: true, messageId: ulid(5) } }))
  rig.send('first')
  await flush()
  expect(pendings(rig).length).toBe(1)
  rig.receive(echo(5, 'first'))
  expect(pendings(rig).length).toBe(0)
  expect(rig.ids().length).toBe(2)
  const gate = rig.fake.hold('POST', 'intent')
  rig.send('second')
  rig.receive(echo(6, 'second'))
  expect(pendings(rig).length).toBe(0)
  gate.release()
  await flush()
  expect(pendings(rig).length).toBe(0)
  expect(rig.ids().length).toBe(3)
})

test('sending scrolls the new bubble into view', async () => {
  const rig = chatRig({ history: { 1: run(30) } })
  await rig.open(CONV)
  const node = rig.scroller()
  const targets: number[] = []
  node.scroll = ((options: ScrollToOptions) => {
    targets.push(options.top ?? -1)
  }) as typeof node.scroll
  rig.scrollTo(500)
  rig.send('mine')
  await flush()
  expect(targets).toEqual([0])
  expect(pendings(rig).length).toBe(1)
})

test('a confirmed message keeps the pending bubble node and only swaps the spinner for the time, whichever of echo and answer comes first', async () => {
  const rig = chatRig({ history: { 1: run(1) } })
  await rig.open(CONV)
  const gate = rig.fake.hold('POST', 'intent')
  rig.send('steady')
  const bubble = pendings(rig)[0]
  rig.receive(echo(7, 'steady'))
  expect(pendings(rig).length).toBe(0)
  const row = byId(rig, 7)
  expect(row === bubble).toBe(true)
  expect(row?.getAttribute('data-fresh')).toBe('false')
  expect(row?.querySelector('[data-testid="spinner"]')).toBeNull()
  expect(row?.textContent).toMatch(/\d:\d\d/)
  gate.release()
  await flush()
  expect(byId(rig, 7) === bubble).toBe(true)
  rig.fake.on('POST', 'intent', () => ({ body: { ok: true, messageId: ulid(8) } }))
  rig.send('later')
  await flush()
  const second = pendings(rig)[0]
  rig.receive(echo(8, 'later'))
  expect(byId(rig, 8) === second).toBe(true)
})
