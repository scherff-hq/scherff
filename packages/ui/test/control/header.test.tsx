import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { applyEvent, en, setUiLocale } from '@scherff/client'
import { chatRig, flush } from '../chat/support'
import { ulid } from '../support'
import { CAPS, dashboard, machines, session } from './support'
import { must } from '../list/support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

type Rig = ReturnType<typeof chatRig>

function withSession(extra: Parameters<typeof session>[1] = {}, onlineOthers = true): Rig {
  const rig = chatRig()
  const list = machines().map((machine) => (machine.id === 'm2' ? { ...machine, online: onlineOthers } : machine))
  act(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 1, state: dashboard({ sessions: [session(1, extra)], machines: list }) } as never)
  })
  return rig
}

async function show(rig: Rig): Promise<void> {
  await rig.open(1)
  await flush()
}

const buttons = (rig: Rig): string[] => rig.view.queryAllByTestId('head-chip').map((el) => el.getAttribute('data-kind') ?? '')
const menuItems = (rig: Rig): string[] => rig.view.queryAllByTestId('menu-item').map((el) => el.textContent)
const click = (node: Element | null): void => {
  act(() => {
    fireEvent.click(must(node))
  })
}
const more = (rig: Rig): HTMLElement => must(rig.view.container.querySelector<HTMLElement>('[data-testid=head-chip][data-kind=more]'))
const actions = (rig: Rig): unknown[] => rig.intents().map((call) => (call.body as { action: unknown }).action)

test('a live session shows at most close, compact and subagents plus a more button that holds the handoff targets', async () => {
  const rig = withSession()
  await show(rig)
  expect(buttons(rig)).toEqual(['action', 'compact', 'subagents', 'more'])
  expect(rig.view.queryAllByTestId('menu').length).toBe(0)
  click(more(rig))
  await flush()
  expect(menuItems(rig)).toEqual([en['head.handoff'].replace('{machine}', 'pi')])
  expect(rig.view.container.querySelector('[data-testid=head-actions] [data-kind=action]')?.textContent).toBe(t('en', 'button_stop'))
})

test('the more button toggles its menu and survives a header repaint', async () => {
  const rig = withSession()
  await show(rig)
  click(more(rig))
  await flush()
  expect(rig.view.queryAllByTestId('menu').length).toBe(1)
  click(more(rig))
  await flush()
  expect(rig.view.queryAllByTestId('menu').length).toBe(0)
  click(more(rig))
  await flush()
  expect(rig.view.queryAllByTestId('menu').length).toBe(1)
  act(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 2, state: dashboard({ sessions: [session(1)] }) } as never)
  })
  expect(rig.view.queryAllByTestId('menu').length).toBe(1)
  click(document.body)
  await flush()
  expect(rig.view.queryAllByTestId('menu').length).toBe(0)
})

test('the buttons send the exact actions', async () => {
  const rig = withSession()
  await show(rig)
  for (const kind of ['action', 'compact', 'subagents']) {
    click(rig.view.container.querySelector(`[data-testid=head-actions] [data-kind=${kind}]`))
    await flush()
  }
  click(more(rig))
  await flush()
  click(rig.view.queryAllByTestId('menu-item')[0] ?? null)
  await flush()
  const id = ulid(1)
  expect(actions(rig)).toEqual([
    { type: 'session.close', conversationId: id, confirm: false },
    { type: 'session.compact', conversationId: id },
    { type: 'session.subagents', conversationId: id },
    { type: 'session.handoff', conversationId: id, target: 'm2' },
  ])
})

test('capabilities hide compact, subagents, handoff and terminal', async () => {
  const rig = withSession({ capabilities: { ...CAPS, compact: false, subagents: false, handoff: false, terminal: false } })
  await show(rig)
  expect(buttons(rig)).toEqual(['action'])
  expect(rig.view.queryAllByTestId('head-terminal').length).toBe(0)
})

test('a provider with the activity capability gets the terminal button for its read-only view', async () => {
  const rig = withSession({ capabilities: { ...CAPS, terminal: false, activity: true } })
  await show(rig)
  expect(rig.view.queryAllByTestId('head-terminal').length).toBe(1)
})

test('subagents follow their own capability and not compact', async () => {
  const rig = withSession({ capabilities: { ...CAPS, compact: false, handoff: false, terminal: false } })
  await show(rig)
  expect(buttons(rig)).toEqual(['action', 'subagents'])
})

test('an offline machine is not a handoff target so there is no more button, and a conversation without a live session has no buttons', async () => {
  const rig = withSession({}, false)
  await show(rig)
  expect(buttons(rig)).toEqual(['action', 'compact', 'subagents'])
  await rig.open(2)
  await flush()
  expect(buttons(rig)).toEqual([])
})

test('the terminal button needs the capability and a terminal opener and opens it for the conversation', async () => {
  const none = withSession({ capabilities: { ...CAPS, terminal: false } })
  await show(none)
  expect(none.view.queryAllByTestId('head-terminal').length).toBe(0)
  cleanup()
  const rig = withSession()
  await show(rig)
  click(rig.view.getByTestId('head-terminal'))
  await flush()
  expect(rig.session.terminal.current()).toBe(ulid(1))
})

test('other session actions and extra chips beyond three go into the menu in order', async () => {
  const keep = { action: { type: 'session.keepOpen', conversationId: ulid(1) }, label: { text: 'Keep open' } }
  const rig = withSession({ actions: [session(1).actions[0] as never, keep as never] }, false)
  await show(rig)
  expect(buttons(rig)).toEqual(['action', 'compact', 'subagents', 'more'])
  click(more(rig))
  await flush()
  expect(menuItems(rig)).toEqual(['Keep open'])
})

test('an ACP session offers the always accept item in the more menu, turning it on when off and off when on, and a Claude session has none', async () => {
  const bare = { ...CAPS, compact: false, subagents: false, handoff: false, terminal: false }
  const off = withSession({ capabilities: bare, autoAccept: false })
  await show(off)
  expect(buttons(off)).toEqual(['action', 'more'])
  click(more(off))
  await flush()
  expect(menuItems(off)).toEqual([en['head.auto_accept_on']])
  click(off.view.getByTestId('menu-item'))
  await flush()
  expect(actions(off)).toEqual([{ type: 'session.autoAccept', conversationId: ulid(1), on: true }])
  cleanup()
  const on = withSession({ capabilities: bare, autoAccept: true })
  await show(on)
  click(more(on))
  await flush()
  expect(menuItems(on)).toEqual([en['head.auto_accept_off']])
  click(on.view.getByTestId('menu-item'))
  await flush()
  expect(actions(on)).toEqual([{ type: 'session.autoAccept', conversationId: ulid(1), on: false }])
  cleanup()
  const claude = withSession({ capabilities: bare })
  await show(claude)
  expect(buttons(claude)).toEqual(['action'])
})
