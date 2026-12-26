import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { en, setUiLocale, tr } from '@scherff/client'
import { ulid } from '../support'
import { chip, chipOn, chipTexts, dashboard, flush, focus, machines, offered, opened, openRow, type, valueOf } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const panel = {
  connections: [
    {
      id: 'c1',
      label: 'Claude key',
      kind: 'anthropic',
      models: [
        { id: 'm-1', label: 'Model One' },
        { id: 'm-2', label: '' },
      ],
    },
    { id: 'c2', label: 'Home', kind: 'openai', models: [], error: 'connection refused' },
  ],
  conversations: [],
}

const withChat = (extra: Parameters<typeof dashboard>[0] = {}) => ({ dashboard: dashboard({ chat: panel, ...extra }) })

const SERVER = 'server:'

const solo = () => machines().slice(0, 1)

async function onServer(options: Parameters<typeof opened>[0] = withChat()): Promise<ControlRig> {
  const rig = await opened(options)
  chip(rig, 'ns-machine', SERVER)
  return rig
}

test('the server is offered after the machines, even with one machine, and only with a connection', async () => {
  const many = await opened(withChat())
  expect(chipTexts(many, 'ns-machine')).toEqual(['mac', 'pi', `old · ${en['control.offline']}`, en['server.choice']])
  expect(chipOn(many, 'ns-machine')).toBe('m1')
  cleanup()
  const one = await opened(withChat({ machines: solo() }))
  expect(chipTexts(one, 'ns-machine')).toEqual(['mac', en['server.choice']])
  cleanup()
  const none = await opened({ dashboard: dashboard({ machines: solo(), chat: { connections: [], conversations: [] } }) })
  expect(offered(none, 'ns-machine')).toBe(false)
})

test('the server is preselected when there is no machine or none is online', async () => {
  for (const list of [[], machines().map((machine) => ({ ...machine, online: false }))]) {
    const rig = await opened(withChat({ machines: list }))
    expect(valueOf(rig, 'ns-machine')).toBe(en['server.choice'])
    expect(offered(rig, 'ns-model')).toBe(true)
    cleanup()
  }
})

test('with the server picked the dialog asks for a model of any connection, group and name only', async () => {
  const rig = await onServer()
  expect(chipTexts(rig, 'ns-model')).toEqual(['Model One', 'm-2'])
  expect(rig.all('choice-group').map((node) => node.textContent)).toEqual(['Claude key', 'Home'])
  expect(rig.text('choice-blocked')).toContain(en['models.error_unknown'])
  openRow(rig, 'ns-name')
  expect([rig.all('ns-group-search').length, rig.all('ns-name').length]).toEqual([1, 1])
  expect(['ns-fav', 'ns-acct'].map((id) => offered(rig, id))).toEqual([false, false])
  expect(rig.all('ns-provider').length).toBe(0)
  expect(rig.text('ns-paid')).toBe(en['server.paid'])
})

test('the dialog says the server strings in Turkish', async () => {
  const rig = await onServer({ ...withChat(), locale: 'tr' })
  expect(chipTexts(rig, 'ns-machine').at(-1)).toBe(tr['server.choice'])
  expect(rig.text('ns-paid')).toBe(tr['server.paid'])
})

test('connections without models show why and block start', async () => {
  const rig = await onServer({ dashboard: dashboard({ chat: { ...panel, connections: panel.connections.slice(1) } }) })
  expect(offered(rig, 'ns-model')).toBe(false)
  expect(rig.text('ns-no-models')).toContain(en['server.no_models'])
  expect(rig.text('ns-no-models')).toContain(en['models.error_unknown'])
  expect(rig.one('ns-start').getAttribute('aria-disabled')).toBe('true')
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([])
})

test('start sends the chat in the chosen folder, opens it and closes the dialog', async () => {
  const rig = await onServer({ ...withChat(), folders: [{ id: 'f1', name: 'Work', parentId: null }] })
  chip(rig, 'ns-model', '["c1","m-2"]')
  focus(rig, 'ns-group-search')
  chip(rig, 'ns-group', 'f1')
  type(rig, 'ns-name', '  ideas ')
  rig.result.value = { ok: true, conversationId: ulid(30) }
  rig.press('ns-start')
  await flush()
  const sent = rig.fake.calls.filter((call) => call.path === 'intent').map((call) => call.body)
  expect(sent).toEqual([
    {
      type: 'perform',
      action: { type: 'plugin.action', plugin: 'chat', kind: 'start', payload: { connectionId: 'c1', model: 'm-2', name: 'ideas' } },
      folderId: 'f1',
    },
  ])
  expect(rig.state.current).toBe(ulid(30))
  expect(rig.all('newses').length).toBe(0)
})

test('a refused chat is shown and keeps the dialog open', async () => {
  const rig = await onServer()
  rig.result.value = { ok: false, code: 'connection_unknown' }
  rig.press('ns-start')
  await flush()
  expect(rig.toasts).toEqual([t('en', 'connection_unknown')])
  expect(rig.all('newses').length).toBe(1)
})
