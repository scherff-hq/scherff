import { expect, test } from 'bun:test'
import { act } from 'react'
import { applyBoot } from '@scherff/client'
import { faviconUri } from '../../src/assets/favicon'
import { faviconUnreadUri } from '../../src/assets/favicon-unread'
import { Favicon } from '../../src/shell/Favicon'
import { renderUi } from '../render'
import { bootPayload, conversation, sessionWrap } from '../support'

const href = (): string | null => document.querySelector('link[rel=icon]')?.getAttribute('href') ?? null

test('the favicon shows the unread icon while any conversation has unread messages and the plain one otherwise', () => {
  const wrapped = sessionWrap(<Favicon />)
  renderUi(wrapped.element)
  expect(href()).toBe(faviconUri)
  const id = conversation(1).id
  act(() => {
    applyBoot(wrapped.state, bootPayload({ conversations: [conversation(1)], readState: [{ conversationId: id, readUpTo: undefined, unread: 3 }] }))
  })
  expect(href()).toBe(faviconUnreadUri)
  act(() => {
    applyBoot(wrapped.state, bootPayload({ conversations: [conversation(1)], readState: [{ conversationId: id, readUpTo: undefined, unread: 0 }] }))
  })
  expect(href()).toBe(faviconUri)
})
