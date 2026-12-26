import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { applyEvent, en, setUiLocale } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { chatRig } from '../chat/support'
import { must } from '../list/support'
import { CAPS, CLAUDE, chip, chipOn, chipTexts, dashboard, flush, machines, offered, opened } from './support'
import type { ControlRig } from './support'
import { session } from '../control/support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const MODELS = [
  { id: 'luna[low]', label: 'Luna (low)' },
  { id: 'luna[medium]', label: 'Luna (medium)' },
  { id: 'luna[high]', label: 'Luna (high)' },
  { id: 'old[low]', label: 'Old (low)' },
  { id: 'old[medium]', label: 'Old (medium)' },
]
const CODEX = { id: 'codex', label: 'Codex', capabilities: { ...CAPS, login: true } }

function withCodex(over: object = {}): DashboardState {
  const [first, ...rest] = machines()
  const codex = [{ id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true, models: MODELS, ...over }]
  return dashboard({ machines: [{ ...first, accounts: { ...first?.accounts, codex }, providers: [CLAUDE, CODEX] }, ...rest] as never })
}

async function codexForm(over: object = {}): Promise<ControlRig> {
  const rig = await opened({ dashboard: withCodex(over) })
  chip(rig, 'ns-provider', 'codex')
  return rig
}

const started = (rig: ControlRig): { model?: string } => rig.intents()[0] as { model?: string }

test('a subscription account offers its models, with the default first and no level until a model is picked', async () => {
  const rig = await codexForm()
  expect(chipTexts(rig, 'ns-model')).toEqual([en['models.default'], 'Luna', 'Old'])
  expect(chipOn(rig, 'ns-model')).toBe('')
  expect(offered(rig, 'ns-level')).toBe(false)
  rig.press('ns-start')
  await flush()
  expect(started(rig).model).toBeUndefined()
})

test('picking a model and a level starts the session on it', async () => {
  const rig = await codexForm()
  chip(rig, 'ns-model', 'Luna')
  expect(chipTexts(rig, 'ns-level')).toEqual([en['models.level_low'], en['models.level_medium'], en['models.level_high']])
  expect(chipOn(rig, 'ns-level')).toBe('luna[medium]')
  chip(rig, 'ns-level', 'luna[low]')
  chip(rig, 'ns-model', 'Old')
  expect(chipOn(rig, 'ns-level')).toBe('old[low]')
  rig.press('ns-start')
  await flush()
  expect(started(rig).model).toBe('old[low]')
})

test('the last model of the account is picked beforehand and the default can be chosen again', async () => {
  const rig = await codexForm({ lastModel: 'luna[high]' })
  expect(chipOn(rig, 'ns-model')).toBe('Luna')
  expect(chipOn(rig, 'ns-level')).toBe('luna[high]')
  chip(rig, 'ns-model', '')
  rig.press('ns-start')
  await flush()
  expect(started(rig).model).toBeUndefined()
})

test('an account without a model list shows no model choice', async () => {
  const rig = await opened()
  expect(offered(rig, 'ns-model')).toBe(false)
})

async function openChat(over: object): Promise<ReturnType<typeof chatRig>> {
  const rig = chatRig()
  act(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 1, state: dashboard({ sessions: [session(1, over)] }) } as never)
  })
  await rig.open(1)
  await flush()
  act(() => {
    fireEvent.click(must(rig.view.container.querySelector('[data-testid=head-chip][data-kind=more]')))
  })
  await flush()
  return rig
}

const items = (rig: ReturnType<typeof chatRig>): HTMLElement[] => rig.view.queryAllByTestId('menu-item')
const press = async (rig: ReturnType<typeof chatRig>, text: string): Promise<void> => {
  act(() => {
    fireEvent.click(must(items(rig).find((el) => el.textContent.includes(text)) ?? null))
  })
  await flush()
}

test('an open chat shows its model in the menu and changes it', async () => {
  const rig = await openChat({ models: MODELS, model: 'luna[high]' })
  await press(rig, en['models.current'].replace('{model}', `Luna · ${en['models.level_high']}`))
  expect(items(rig).filter((el) => ['Luna', 'Old'].some((name) => el.textContent.includes(name))).length).toBe(2)
  await press(rig, 'Luna')
  await press(rig, en['models.level_low'])
  expect(rig.intents().map((call) => (call.body as { action: unknown }).action)).toEqual([
    { type: 'session.setModel', conversationId: session(1).conversationId, model: 'luna[low]' },
  ])
})

test('a working chat cannot change its model and a chat without models has no such item', async () => {
  const busy = await openChat({ models: MODELS, model: 'luna[high]', status: 'busy' })
  await press(busy, 'Luna')
  expect(busy.intents()).toEqual([])
  cleanup()
  const none = await openChat({})
  expect(items(none).some((el) => el.textContent.includes('Model'))).toBe(false)
})
