import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { applyEvent, setUiLocale } from '@scherff/client'
import { controlRig, dashboard, flush } from './support'
import { must } from '../list/support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const open = { type: 'plugin.action', plugin: 'alpha', kind: 'menu', payload: { page: 1 } } as const
const buttons = [
  { plugin: 'alpha', id: 'menu', label: { text: 'Menu' }, action: open },
  { plugin: 'beta', id: 'stopper', label: { code: 'button_stop' }, action: { type: 'plugin.action', plugin: 'beta', kind: 'list' } },
] as const

test('dashboard plugin buttons join the action row with their own labels', async () => {
  const rig = await controlRig({ dashboard: dashboard({ plugins: [...buttons] }) })
  const found = rig.all('plugin-button')
  expect(found.map((el) => el.textContent)).toEqual(['Menu', t('en', 'button_stop')])
  expect(found.map((el) => el.getAttribute('data-plugin'))).toEqual(['alpha', 'beta'])
  expect(found[0]?.parentElement).toBe(rig.one('ctl-new').parentElement)
})

test('pressing a plugin button performs exactly its plugin.action and a refusal is toasted', async () => {
  const rig = await controlRig({ dashboard: dashboard({ plugins: [...buttons] }) })
  rig.press(must(rig.by('plugin-button', 'plugin', 'alpha')))
  await flush()
  expect(rig.intents()).toEqual([open])
  rig.result.value = { ok: false, code: 'not_supported' }
  rig.press(must(rig.by('plugin-button', 'plugin', 'alpha')))
  await flush()
  expect(rig.toasts).toEqual([t('en', 'not_supported')])
})

test('no plugin buttons are drawn when none are registered and a change repaints the row', async () => {
  const rig = await controlRig()
  expect(rig.all('plugin-button')).toHaveLength(0)
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 1, at: 1, state: dashboard({ plugins: [...buttons] }) })
  })
  expect(rig.all('plugin-button')).toHaveLength(2)
})
