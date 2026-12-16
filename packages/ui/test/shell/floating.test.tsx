import { expect, test } from 'bun:test'
import { Text } from 'react-native'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { floating } from '../../src/shell/floating'
import { Empty } from '../../src/shell/Empty'
import { PHONE_QUERY } from '../../src/shell/phone'
import { en } from '@scherff/client'
import { ChatScreen } from '../../src/screens'

test('the floating header and composer cards keep the old wide measures', () => {
  expect(floating.wide.width).toBe('calc(100% - 24px)')
  expect(floating.wide.maxWidth).toBe(696)
  expect(floating.wide.header).toMatchObject({ marginTop: 16, minHeight: 48, paddingLeft: 4, paddingRight: 8, borderRadius: 24 })
  expect(floating.wide.composer).toMatchObject({ marginBottom: 12, padding: 4, borderRadius: 24 })
  expect(floating.wide.contextPaddingLeft).toBe(12)
})

test('the narrow screen keeps the old header wrap, row padding and message gutters', () => {
  expect(floating.narrow).toMatchObject({
    headerWrap: 'wrap',
    actionsOrder: 3,
    backMarginLeft: -6,
    rowPaddingVertical: 9,
    rowPaddingHorizontal: 8,
    messagesPaddingHorizontal: 8,
    downRight: 10,
  })
  expect(floating.narrow.messageMaxWidth).toBe('95%')
  expect(floating.messageMaxWidth).toBe('85%')
})

test('the empty chat is a glass pill with the catalog text, centred', () => {
  const view = renderUi(<Empty />)
  expect(view.getByTestId('empty').textContent).toBe(en['chat.empty'])
  expect(getComputedStyle(view.getByTestId('empty')).borderRadius).toBe('16px')
  expect(getComputedStyle(view.getByTestId('empty')).padding).toBe('4px 14px')
})

test('the chat slot shows the empty pill until a conversation is chosen', () => {
  const view = renderUi(sessionWrap(<ChatScreen />).element)
  expect(view.getByTestId('empty')).not.toBeNull()
})

test('the phone query is the old one', () => {
  expect(PHONE_QUERY).toBe('(pointer: coarse) and (max-width: 760px)')
  expect(Text).toBeDefined()
})
