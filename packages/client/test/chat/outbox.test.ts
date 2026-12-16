import { expect, test } from 'bun:test'
import { applyBoot, createApiClient, createOutbox, createState, en } from '../../src'
import { bootPayload, conversation, fakeApi, settle, ulid } from '../support'

function rig(): { outbox: ReturnType<typeof createOutbox>; fake: ReturnType<typeof fakeApi>; toasts: string[] } {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: [conversation(1)] }))
  const fake = fakeApi('/app/')
  const toasts: string[] = []
  const api = createApiClient({ fetch: fake.fetch, base: '/app/' })
  const outbox = createOutbox({
    state,
    api,
    toast: (text) => {
      toasts.push(text)
    },
    now: () => 1,
    changed: () => undefined,
  })
  return { outbox, fake, toasts }
}

test('a send that never reaches the network fails the item instead of leaving it sending', async () => {
  const { outbox, fake, toasts } = rig()
  fake.on('POST', 'intent', () => {
    throw new TypeError('network down')
  })
  outbox.send(ulid(1), 'hello', undefined)
  await settle()
  expect(outbox.of(ulid(1)).map((item) => item.status)).toEqual(['failed'])
  expect(toasts).toEqual([en['chat.send_failed']])
})
