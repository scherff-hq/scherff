import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { applyEvent, en, setUiLocale, tr } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { dashboard, session } from '../control/support'
import { chatRig, CONV, conversation, flush, message, ulid } from './support'
import type { RigOptions } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const panel = (answering = false, listed = true) => ({
  connections: [
    {
      id: 'c1',
      label: 'Key',
      kind: 'anthropic',
      models: [
        { id: 'm-1', label: 'Model One' },
        { id: 'm-2', label: '' },
      ],
    },
    { id: 'c2', label: 'Home', kind: 'openai', models: [] },
  ],
  conversations: listed ? [{ conversationId: ulid(CONV), connectionId: 'c1', model: 'm-1', answering }] : [],
})

const board = (answering = false, listed = true): DashboardState => dashboard({ sessions: [], chat: panel(answering, listed) })

const answer = message(1, ulid(CONV), { author: { kind: 'plugin', plugin: 'chat' } })

interface Extra {
  status?: 'open' | 'closed'
  dashboard?: DashboardState
  locale?: RigOptions['locale']
}

async function opened({ status = 'open', locale, dashboard: shown = board() }: Extra = {}) {
  const rig = chatRig({ history: { 1: [answer] }, dashboard: shown, ...(locale === undefined ? {} : { locale }) })
  act(() => {
    applyEvent(rig.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(CONV, { kind: 'plugin', plugin: 'chat', status }) })
  })
  await rig.open(CONV)
  return rig
}

type Rig = Awaited<ReturnType<typeof opened>>

const click = async (node: Element): Promise<void> => {
  act(() => {
    fireEvent.click(node)
  })
  await flush()
}

const items = (rig: Rig): string[] => rig.view.queryAllByTestId('menu-item').map((node) => node.textContent)

const item = (rig: Rig, label: string): HTMLElement => {
  const found = rig.view.queryAllByTestId('menu-item').find((node) => node.textContent === label)
  if (found === undefined) throw new Error(`no menu item ${label} in ${items(rig).join(', ')}`)
  return found
}

const more = async (rig: Rig): Promise<void> => {
  const chip = rig.view.queryAllByTestId('head-chip').find((node) => node.getAttribute('data-kind') === 'more')
  if (chip === undefined) throw new Error('no more chip')
  await click(chip)
}

const actions = (rig: Rig): unknown[] =>
  rig
    .intents()
    .filter((call) => (call.body as { type: string }).type === 'perform')
    .map((call) => (call.body as { action: unknown }).action)

const chatAction = (kind: string, payload: Record<string, unknown> = {}) => ({
  type: 'plugin.action',
  plugin: 'chat',
  kind,
  payload: { conversationId: ulid(CONV), ...payload },
})

test('an answer is signed as the server and the header names the model', async () => {
  const rig = await opened()
  expect(rig.view.getByTestId('who').textContent).toBe(en['server.choice'])
  expect(rig.view.getByTestId('chat-sub').textContent).toBe('Model One')
})

test('a chat offers only chat actions in its header', async () => {
  const rig = await opened()
  expect(rig.view.queryAllByTestId('head-chip').map((node) => node.getAttribute('data-kind'))).toEqual(['more'])
  expect(rig.view.queryByTestId('head-terminal')).toBeNull()
  await more(rig)
  expect(items(rig)).toEqual([en['server.change_model'], en['server.move'], en['server.close']])
})

test('while answering the chat shows it, offers stop by the composer and in the menu, and cannot be moved', async () => {
  const rig = await opened({ dashboard: board(true) })
  expect(rig.view.getByTestId('chat-sub').textContent).toBe(`${en['control.status_busy']} · Model One`)
  await click(rig.view.getByTestId('composer-stop'))
  expect(actions(rig)).toEqual([chatAction('stop')])
  await more(rig)
  expect(item(rig, en['server.move']).hasAttribute('disabled')).toBe(true)
  await click(item(rig, en['server.stop']))
  expect(actions(rig)).toEqual([chatAction('stop'), chatAction('stop')])
})

test('there is no stop button while nothing is answering', async () => {
  const rig = await opened()
  expect(rig.view.queryByTestId('composer-stop')).toBeNull()
})

test('the model can be changed to another connection and model', async () => {
  const rig = await opened()
  await more(rig)
  await click(item(rig, en['server.change_model']))
  expect(items(rig)).toEqual(['Key · Model One', 'Key · m-2', `Home · ${en['server.no_models']}`])
  expect(item(rig, 'Key · Model One').getAttribute('aria-current')).toBe('true')
  expect(item(rig, `Home · ${en['server.no_models']}`).hasAttribute('disabled')).toBe(true)
  await click(item(rig, 'Key · m-2'))
  expect(actions(rig)).toEqual([chatAction('model', { connectionId: 'c1', model: 'm-2' })])
})

test('close asks first, with a stronger question while answering', async () => {
  for (const [answering, question] of [
    [false, en['server.close_confirm']],
    [true, en['server.close_confirm_busy']],
  ] as const) {
    const rig = await opened({ dashboard: board(answering) })
    const asked: string[] = []
    let yes = false
    window.confirm = (text) => {
      asked.push(String(text))
      return yes
    }
    await more(rig)
    await click(item(rig, en['server.close']))
    expect([asked, actions(rig)]).toEqual([[question], []])
    yes = true
    await more(rig)
    await click(item(rig, en['server.close']))
    expect(actions(rig)).toEqual([chatAction('close')])
    cleanup()
  }
})

test('a chat moves to a folder of a computer from a dialog', async () => {
  const rig = await opened()
  await more(rig)
  await click(item(rig, en['server.move']))
  const chosen = (row: string, id: string): void => {
    act(() => {
      fireEvent.click(rig.view.getByTestId(`${row}-toggle`))
    })
    const found = [...rig.view.getByTestId('movechat').querySelectorAll('[data-testid=choice]')].find((node) => node.getAttribute('data-id') === id)
    if (found === undefined) throw new Error(`no ${id}`)
    act(() => {
      fireEvent.click(found)
    })
  }
  chosen('ns-fav', '/work/web')
  chosen('ns-acct', 'a1')
  await click(rig.view.getByTestId('movechat-start'))
  expect(actions(rig)).toEqual([chatAction('move', { machineId: 'm1', cwd: '/work/web', provider: 'claude', accountId: 'a1' })])
  expect(rig.view.queryByTestId('movechat')).toBeNull()
})

test('a refused move keeps the dialog and shows the notice', async () => {
  const rig = await opened()
  rig.result.value = { ok: false, code: 'session_busy' }
  await more(rig)
  await click(item(rig, en['server.move']))
  await click(rig.view.getByTestId('movechat-start'))
  expect(rig.toasts).toEqual([t('en', 'session_busy')])
  expect(rig.view.queryByTestId('movechat')).not.toBeNull()
})

test('a closed chat shows no chat items', async () => {
  const rig = await opened({ status: 'closed' })
  expect(rig.view.queryAllByTestId('head-chip')).toEqual([])
  expect(rig.view.queryByTestId('composer-stop')).toBeNull()
  expect(rig.view.getByTestId('who').textContent).toBe(en['server.choice'])
})

test('a moved chat behaves as a normal session', async () => {
  const rig = await opened({ dashboard: dashboard({ sessions: [session(CONV)], chat: panel(false, false) }) })
  act(() => {
    applyEvent(rig.state, { type: 'conversation.updated', seq: 2, at: 2, conversation: conversation(CONV) })
  })
  await flush()
  expect(rig.view.queryAllByTestId('head-chip').map((node) => node.getAttribute('data-kind'))).toEqual(['links', 'more'])
  await more(rig)
  expect(items(rig)).not.toContain(en['server.close'])
})

test('the chat strings are Turkish on a Turkish panel', async () => {
  const rig = await opened({ locale: 'tr', dashboard: board(true) })
  await more(rig)
  expect(items(rig)).toEqual([tr['server.change_model'], tr['server.move'], tr['server.stop'], tr['server.close']])
  expect(rig.view.getByTestId('composer-stop').getAttribute('aria-label')).toBe(tr['server.stop'])
})
