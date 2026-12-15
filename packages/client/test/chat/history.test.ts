import { expect, test } from 'bun:test'
import type { Message } from '@scherff/sdk/browser'
import { applyBoot, applyEvent, createHistory, createState, fetchNewest, fetchOlder, mergeMessages, resetHistory } from '../../src'
import type { ApiClient } from '../../src'
import { bootPayload, conversation, message, ulid } from '../support'

const CHAT = ulid(1)
const ALL = Array.from({ length: 200 }, (_unused, at) => message(at + 1, CHAT))

function page(list: Message[], before?: string): Message[] {
  return list.filter((item) => before === undefined || item.id < before).slice(-50)
}

function rig(messages: (id: string, before?: string) => Promise<Message[]>) {
  const state = createState()
  applyBoot(state, bootPayload({ conversations: [conversation(1)] }))
  return { state, history: createHistory(), env: { state, api: { messages } as unknown as ApiClient } }
}

test('an update of an old message that is not loaded leaves no hole in the history', async () => {
  const { state, history, env } = rig((_id, before) => Promise.resolve(page(ALL, before)))
  applyEvent(state, { type: 'message.updated', seq: 1, at: 1, message: message(10, CHAT, { editedAt: 5 }) })
  await fetchNewest(history, env, CHAT)
  while (!history.exhausted.has(CHAT)) mergeMessages(state, CHAT, await fetchOlder(history, env, CHAT, state.messages.get(CHAT)?.[0]?.id ?? ''))
  expect(state.messages.get(CHAT)?.length).toBe(200)
})

test('an older page that comes back after a reload is dropped', async () => {
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { state, history, env } = rig((_id, before) => gate.then(() => page(ALL.slice(0, 20), before)))
  const older = fetchOlder(history, env, CHAT, ulid(100))
  applyBoot(state, bootPayload({ conversations: [conversation(1)] }))
  resetHistory(history)
  release()
  expect(await older).toEqual([])
  expect(history.exhausted.has(CHAT)).toBe(false)
})

test('a newest page asked for before a reload is asked for again', async () => {
  const releases: (() => void)[] = []
  const lists = [ALL.slice(0, 5), ALL.slice(0, 8)]
  const { state, history, env } = rig(
    () =>
      new Promise((resolve) => {
        const list = lists[releases.length] ?? []
        releases.push(() => {
          resolve(list)
        })
      }),
  )
  const job = fetchNewest(history, env, CHAT)
  applyBoot(state, bootPayload({ conversations: [conversation(1)] }))
  resetHistory(history)
  releases[0]?.()
  await new Promise((resolve) => setTimeout(resolve, 0))
  releases[1]?.()
  await job
  expect(state.messages.get(CHAT)?.length).toBe(8)
})
