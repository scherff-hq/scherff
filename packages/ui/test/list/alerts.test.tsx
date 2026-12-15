import { expect, test } from 'bun:test'
import { applyBoot, applyEvent, en, setNotificationsEnabled } from '@scherff/client'
import { Favicon } from '../../src/shell/Favicon'
import { act, bootPayload, conversation, folder, message, placed, rig, ulid } from './support'

const extra = <Favicon />

test('the tab title counts unread outside muted folders and the favicon flags it', () => {
  const r = rig({ conversations: [conversation(1), conversation(2)], folders: [folder('q', 'Quiet', { muted: true })], placements: [placed(2, 'q')], extra })
  const plain = document.querySelector('link[rel=icon]')?.getAttribute('href')
  expect(document.title).toBe(en['app.title'])
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 1, at: 1, message: message(10, ulid(1)) })
    applyEvent(r.state, { type: 'message.created', seq: 2, at: 1, message: message(11, ulid(2)) })
  })
  expect(document.title).toBe(`(1) ${en['app.title']}`)
  expect(document.querySelector('link[rel=icon]')?.getAttribute('href')).not.toBe(plain)
})

test('a new message alerts only when the user is away and stops when they return', () => {
  const r = rig({ conversations: [conversation(1, { title: 'Build' }), conversation(2)] })
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 1, at: 1, message: message(10, ulid(1)) })
  })
  expect(document.title).toBe(`(1) ${en['app.title']}`)
  r.away.value = true
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 2, at: 1, message: message(11, ulid(2)) })
  })
  expect(document.title).toContain(en['alert.new_message'].replace('{title}', 'Conversation 2'))
  r.update(() => {
    r.timers.fire()
  })
  expect(document.title).toBe(`(2) ${en['app.title']}`)
  r.away.value = false
  act(() => {
    window.dispatchEvent(new window.Event('focus'))
  })
  expect(document.title).toBe(`(2) ${en['app.title']}`)
})

test('the blink stops when the user returns without any new event', () => {
  const r = rig({ conversations: [conversation(1), conversation(2)] })
  r.away.value = true
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 1, at: 1, message: message(10, ulid(2)) })
  })
  expect(document.title).toContain(en['alert.new_message'].replace('{title}', 'Conversation 2'))
  r.away.value = false
  act(() => {
    window.dispatchEvent(new window.Event('focus'))
  })
  expect(document.title).toBe(`(1) ${en['app.title']}`)
})

test('reloading the boot snapshot after a partial read does not alert for old messages', () => {
  const r = rig({ conversations: [conversation(1), conversation(2)] })
  const snapshot = bootPayload({
    conversations: [conversation(1), conversation(2)],
    readState: [{ conversationId: ulid(2), unread: 2 }],
    lastMessages: [message(9, ulid(2))],
    seq: 5,
  })
  act(() => {
    applyBoot(r.state, snapshot)
  })
  r.away.value = true
  r.timers.delays.length = 0
  act(() => {
    applyEvent(r.state, { type: 'conversation.read', seq: 6, at: 1, conversationId: ulid(2), messageId: ulid(5) })
    applyBoot(r.state, snapshot)
  })
  expect(document.title).toBe(`(2) ${en['app.title']}`)
  expect(r.timers.delays).toEqual([])
})

test('messages in the control conversation never raise the new message alert', () => {
  const r = rig({ conversations: [conversation(1, { kind: 'control', title: 'Control' }), conversation(2)] })
  r.away.value = true
  r.timers.delays.length = 0
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 1, at: 1, message: message(10, ulid(1)) })
  })
  expect(document.title).toBe(en['app.title'])
  expect(r.timers.delays).toEqual([])
})

test('with notifications switched off a new message while away still counts but does not blink', () => {
  const r = rig({ conversations: [conversation(1), conversation(2)] })
  act(() => {
    setNotificationsEnabled(r.state, false)
  })
  r.away.value = true
  act(() => {
    applyEvent(r.state, { type: 'message.created', seq: 1, at: 1, message: message(10, ulid(2)) })
  })
  expect(document.title).toBe(`(1) ${en['app.title']}`)
  expect(r.timers.delays).toEqual([])
})
