import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { chip, controlRig, dashboard, flush, type, offered } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const KEY = 'sk-ant-test-0000000000000000'

async function opened(): Promise<ControlRig> {
  const rig = await controlRig({ dashboard: dashboard({ connections: [] }), section: 'quota' })
  rig.press('accounts-add')
  await flush()
  chip(rig, 'aa-type', 'api')
  return rig
}

function reply(rig: ControlRig, ...replies: object[]): void {
  const fake = rig.fake as unknown as { on: (m: string, p: string, h: () => unknown) => void }
  fake.on('POST', 'intent', () => ({ status: 200, body: replies.shift() }))
}

const holders = (): Element[] => [...document.querySelectorAll('*')].filter((el) => (el as HTMLInputElement).value === KEY || el.textContent.includes(KEY))

test('the API key path asks for type, name and key and no machine', async () => {
  const rig = await opened()
  expect(offered(rig, 'ac-kind')).toBe(true)
  expect(rig.all('ac-name').length).toBe(1)
  expect(rig.all('ac-key').length).toBe(1)
  expect(rig.all('aa-machine').length).toBe(0)
  expect(rig.all('aa-continue').length).toBe(0)
})

test('save is off until a name and a key are given', async () => {
  const rig = await opened()
  expect(rig.one('ac-save').getAttribute('aria-disabled')).toBe('true')
  type(rig, 'ac-name', 'work')
  expect(rig.one('ac-save').getAttribute('aria-disabled')).toBe('true')
  type(rig, 'ac-key', KEY)
  expect(rig.one('ac-save').getAttribute('aria-disabled')).not.toBe('true')
})

test('saving sends one connection.save with the trimmed name, then closes the dialog', async () => {
  const rig = await opened()
  type(rig, 'ac-name', ' work ')
  type(rig, 'ac-key', KEY)
  reply(rig, { ok: true })
  rig.press('ac-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'connection.save', kind: 'anthropic', label: 'work', key: KEY }])
  expect(rig.all('addaccount').length).toBe(0)
})

test('the key field is masked, and its value is in no other element, also after success', async () => {
  const rig = await opened()
  type(rig, 'ac-name', 'work')
  type(rig, 'ac-key', KEY)
  const field = rig.one('ac-key') as HTMLInputElement
  expect(field.type).toBe('password')
  expect(field.getAttribute('autocomplete')).toBe('off')
  expect(field.getAttribute('autocorrect')).toBe('off')
  expect(field.getAttribute('spellcheck')).toBe('false')
  expect(holders()).toEqual([field])
  reply(rig, { ok: true })
  rig.press('ac-save')
  await flush()
  expect(holders().length).toBe(0)
  rig.press('accounts-add')
  await flush()
  chip(rig, 'aa-type', 'api')
  expect((rig.one('ac-key') as HTMLInputElement).value).toBe('')
})

test('a refusal shows its notice and keeps the fields so the key can be fixed', async () => {
  const rig = await opened()
  type(rig, 'ac-name', 'work')
  type(rig, 'ac-key', KEY)
  reply(rig, { ok: false, code: 'connection_key_rejected' }, { ok: true })
  rig.press('ac-save')
  await flush()
  expect(rig.all('addaccount').length).toBe(1)
  expect(rig.text('ac-error')).toContain('provider rejected this key')
  expect((rig.one('ac-key') as HTMLInputElement).value).toBe(KEY)
  expect((rig.one('ac-name') as HTMLInputElement).value).toBe('work')
  expect(rig.text('ac-error')).not.toContain(KEY)
  rig.press('ac-save')
  await flush()
  expect(rig.all('addaccount').length).toBe(0)
  expect(rig.intents().length).toBe(2)
})

test('typing again clears the old refusal', async () => {
  const rig = await opened()
  type(rig, 'ac-name', 'work')
  type(rig, 'ac-key', KEY)
  reply(rig, { ok: false, code: 'connection_key_rejected' })
  rig.press('ac-save')
  await flush()
  expect(rig.all('ac-error').length).toBe(1)
  type(rig, 'ac-key', `${KEY}1`)
  expect(rig.all('ac-error').length).toBe(0)
})
