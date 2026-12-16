import { expect, test } from 'bun:test'
import { act } from 'react'
import { select } from '@scherff/client'
import { Text } from 'react-native'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { Shell, useShell } from '../../src/shell/Shell'
import { sideWidth } from '../../src/shell/sidebar'

function Probe(): React.JSX.Element {
  const { rail, wide, chatOpen } = useShell()
  return <Text testID="probe">{`${String(wide)}:${String(rail)}:${String(chatOpen)}`}</Text>
}

function mount(width: number, prefs?: { sidebarWidth: number }) {
  const wrapped = sessionWrap(<Shell list={<Text testID="the-list">list</Text>} chat={<Text testID="the-chat">chat</Text>} />, {
    boot: { prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [], ...prefs } },
  })
  const view = renderUi(wrapped.element, { width })
  return { ...wrapped, view }
}

test('on a wide screen the list and the chat sit side by side with the resizer on the list edge', () => {
  const { view } = mount(1280)
  expect(view.getByTestId('side').contains(view.getByTestId('the-list'))).toBe(true)
  expect(view.getByTestId('view').contains(view.getByTestId('the-chat'))).toBe(true)
  expect(view.getByTestId('side').contains(view.getByTestId('resizer'))).toBe(true)
  expect(view.getByTestId('side').style.display).not.toBe('none')
  expect(view.getByTestId('view').style.display).not.toBe('none')
})

test('the side card floats with the old margins, corners and width variables', () => {
  const { view } = mount(1280)
  const side = view.getByTestId('side')
  expect(side.style.margin).toBe('16px 8px 16px 16px')
  expect(side.style.borderRadius).toBe('24px')
  expect(side.style.width).toBe('320px')
  expect(sideWidth(undefined, 1280)).toEqual({ width: 320, rail: false })
  expect(sideWidth(900, 1280).width).toBe(616)
  expect(sideWidth(100, 1280)).toEqual({ width: 240, rail: false })
})

test('on a narrow screen the list is the only screen until a conversation opens, then only the chat', () => {
  const { view, state } = mount(720)
  expect(view.getByTestId('side').style.display).toBe('flex')
  expect(view.getByTestId('view').style.display).toBe('none')
  expect(view.queryByTestId('resizer')).toBeNull()
  act(() => {
    select(state, 'x')
  })
  expect(view.getByTestId('side').style.display).toBe('none')
  expect(view.getByTestId('view').style.display).toBe('flex')
  act(() => {
    select(state, undefined)
  })
  expect(view.getByTestId('side').style.display).toBe('flex')
  expect(view.getByTestId('view').style.display).toBe('none')
})

test('the narrow list has no margin and no corners, and the screen follows a resize in place', () => {
  const { view } = mount(1280)
  view.resize(320)
  const side = view.getByTestId('side')
  expect(side.style.margin).toBe('')
  expect(side.style.borderRadius).toBe('')
  expect(view.queryByTestId('resizer')).toBeNull()
  view.resize(1280)
  expect(view.getByTestId('resizer')).not.toBeNull()
})

test('the shell publishes the rail and the layout to the screens inside it', () => {
  const wrapped = sessionWrap(<Shell list={<Probe />} chat={null} />, {
    boot: { prefs: { liveOnly: false, liveOnlyFolders: {}, pinned: [], sidebarWidth: 96 } },
  })
  const view = renderUi(wrapped.element, { width: 1280 })
  expect(view.getByTestId('probe').textContent).toBe('true:true:false')
})

test('the page title is a heading only screen readers reach', () => {
  const { view } = mount(1280)
  const title = view.getByTestId('title')
  expect(title.getAttribute('role')).toBe('heading')
  expect(title.getAttribute('aria-level')).toBe('1')
  expect(title.textContent).toBe('Scherff')
})

test('crossing the narrow breakpoint with a conversation open keeps the chat mounted so the reply bar and scroll are not lost', () => {
  const { view, state } = mount(1280)
  act(() => {
    select(state, 'x')
  })
  const chat = view.getByTestId('the-chat')
  view.resize(600)
  expect(view.getByTestId('the-chat')).toBe(chat)
  view.resize(1280)
  expect(view.getByTestId('the-chat')).toBe(chat)
})
