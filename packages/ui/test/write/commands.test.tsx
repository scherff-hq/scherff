import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { en, tr } from '@scherff/client'
import { liveEntry } from '../list/support'
import { chatRig } from '../chat/support'
import { bootPayload } from '../support'
import { act, click, CONV, flush, input, intentsOf, key, type, ulid } from './support'

const dashboard = { ...bootPayload().dashboard, sessions: [liveEntry(CONV)] }

async function composing(text = '/', locale: 'en' | 'tr' = 'en') {
  const rig = chatRig({ dashboard, locale })
  await rig.open(CONV)
  type(rig, text)
  return rig
}

type Rig = Awaited<ReturnType<typeof composing>>
const shown = (rig: Rig): string[] => rig.view.queryAllByTestId('cmd-name').map((node) => node.textContent)
const current = (rig: Rig): string | undefined =>
  rig.view
    .queryAllByTestId('cmd')
    .find((node) => node.getAttribute('data-current') === 'true')
    ?.querySelector('[data-testid="cmd-name"]')?.textContent
const performed = (rig: Rig) => intentsOf(rig).filter((body) => body.type === 'perform')

test('typing a slash opens the list with names and catalog descriptions and typing on filters it', async () => {
  const rig = await composing()
  expect(shown(rig)).toEqual(['/ajanlar', '/agents', '/kapat', '/alarm'])
  expect(rig.view.queryAllByTestId('cmd-desc')[0]?.textContent).toBe(en['cmd.subagents'])
  type(rig, '/ka')
  expect(shown(rig)).toEqual(['/kapat'])
  type(rig, '/kapat now')
  expect(rig.view.queryByTestId('cmdlist')).toBeNull()
  type(rig, 'hello /')
  expect(rig.view.queryByTestId('cmdlist')).toBeNull()
})

test('descriptions follow the locale', async () => {
  const rig = await composing('/', 'tr')
  expect(rig.view.queryAllByTestId('cmd-desc')[0]?.textContent).toBe(tr['cmd.subagents'])
})

test('arrow keys move the highlight, enter performs the highlighted command and clears the input', async () => {
  const rig = await composing()
  expect(current(rig)).toBe('/ajanlar')
  key(rig, 'ArrowDown')
  key(rig, 'ArrowDown')
  expect(current(rig)).toBe('/kapat')
  key(rig, 'ArrowDown')
  expect(current(rig)).toBe('/alarm')
  key(rig, 'ArrowDown')
  expect(current(rig)).toBe('/ajanlar')
  key(rig, 'ArrowUp')
  key(rig, 'ArrowUp')
  expect(current(rig)).toBe('/kapat')
  key(rig, 'Enter')
  await flush()
  expect(performed(rig).map((body) => body.action)).toEqual([{ type: 'session.close', conversationId: ulid(CONV), confirm: false }])
  expect(input(rig).value).toBe('')
  expect(rig.view.queryByTestId('cmdlist')).toBeNull()
})

test('Tab picks the highlighted command like Enter and Shift+Enter does not', async () => {
  const rig = await composing('/ag')
  key(rig, 'Enter', { shiftKey: true })
  await flush()
  expect(performed(rig).length).toBe(0)
  key(rig, 'Tab')
  await flush()
  expect(performed(rig).map((body) => body.action)).toEqual([{ type: 'session.subagents', conversationId: ulid(CONV) }])
})

test('clicking a command performs it and no chat message is sent', async () => {
  const rig = await composing('/ag')
  click(rig.view.queryAllByTestId('cmd')[0] ?? null)
  await flush()
  expect(intentsOf(rig).filter((body) => body.type === 'perform')).toEqual([
    { type: 'perform', action: { type: 'session.subagents', conversationId: ulid(CONV) } },
  ])
  expect(intentsOf(rig).filter((body) => body.type === 'userMessage').length).toBe(0)
})

test('hovering a row selects it and pressing the mouse button on a row keeps the input focused', async () => {
  const rig = await composing()
  const rows = rig.view.queryAllByTestId('cmd')
  act(() => {
    fireEvent.mouseMove(rows[2] as Element)
  })
  expect(current(rig)).toBe('/kapat')
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  act(() => {
    rows[1]?.dispatchEvent(down)
  })
  expect(down.defaultPrevented).toBe(true)
})

test('escape closes only the list and keeps the text', async () => {
  const rig = await composing()
  key(rig, 'Escape')
  expect(rig.view.queryByTestId('cmdlist')).toBeNull()
  expect(input(rig).value).toBe('/')
  expect(intentsOf(rig).filter((body) => body.type === 'perform' || body.type === 'userMessage').length).toBe(0)
})

test('the list closes when the input loses focus', async () => {
  const rig = await composing()
  act(() => {
    fireEvent.blur(input(rig))
  })
  expect(rig.view.queryByTestId('cmdlist')).toBeNull()
})

test('a conversation without a live session offers only the alarm command', async () => {
  const rig = chatRig({ dashboard })
  await rig.open(2)
  type(rig, '/')
  expect(shown(rig)).toEqual(['/alarm'])
})

test('choosing /alarm puts its text in the input, keeps it as the draft and performs nothing', async () => {
  const rig = await composing('/al')
  key(rig, 'Enter')
  await flush()
  expect(input(rig).value).toBe('/alarm ')
  expect(rig.state.drafts.get(ulid(CONV))).toBe('/alarm ')
  expect(rig.view.queryByTestId('cmdlist')).toBeNull()
  expect(intentsOf(rig).filter((body) => body.type === 'perform' || body.type === 'userMessage').length).toBe(0)
})
