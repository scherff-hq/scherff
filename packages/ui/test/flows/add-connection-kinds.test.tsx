import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import { chip, chipTexts, controlRig, dashboard, flush, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const KEY = 'test-key-0000000000000000'
const URL = 'https://models.example.test/v1'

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

const disabled = (rig: ControlRig): boolean => rig.one('ac-save').getAttribute('aria-disabled') === 'true'

test('the kind choice offers Claude API, Gemini API and OpenAI compatible', async () => {
  const rig = await opened()
  expect(chipTexts(rig, 'ac-kind')).toEqual([en['models.kind_anthropic'], en['models.kind_gemini'], en['models.kind_openai']])
  expect(en['models.kind_gemini']).toBe('Gemini API')
  expect(en['models.kind_openai']).toBe('OpenAI compatible')
  expect(tr['models.kind_openai']).toBe('OpenAI uyumlu')
  expect(tr['models.form_url']).toBe('Adres')
  expect(tr['models.form_context']).toBe('Bağlam boyutu (isteğe bağlı)')
})

test('only the OpenAI compatible key label says it is optional', async () => {
  const rig = await opened()
  const shownText = (): string => document.body.textContent
  expect(en['models.form_key_optional']).toBe('Key (optional)')
  expect(tr['models.form_key_optional']).toBe('Anahtar (isteğe bağlı)')
  expect(shownText()).not.toContain(en['models.form_key_optional'])
  chip(rig, 'ac-kind', 'gemini')
  expect(shownText()).not.toContain(en['models.form_key_optional'])
  chip(rig, 'ac-kind', 'openai')
  expect(shownText()).toContain(en['models.form_key_optional'])
  chip(rig, 'ac-kind', 'anthropic')
  expect(shownText()).not.toContain(en['models.form_key_optional'])
})

test('address and context fields show only for OpenAI compatible', async () => {
  const rig = await opened()
  expect(rig.all('ac-url').length).toBe(0)
  expect(rig.all('ac-context').length).toBe(0)
  chip(rig, 'ac-kind', 'gemini')
  expect(rig.all('ac-url').length).toBe(0)
  expect(rig.all('ac-key').length).toBe(1)
  chip(rig, 'ac-kind', 'openai')
  expect(rig.all('ac-url').length).toBe(1)
  expect(rig.all('ac-context').length).toBe(1)
  expect(rig.all('ac-key').length).toBe(1)
})

test('gemini needs a name and a key, openai compatible needs a name and an address', async () => {
  const rig = await opened()
  chip(rig, 'ac-kind', 'gemini')
  type(rig, 'ac-name', 'g')
  expect(disabled(rig)).toBe(true)
  type(rig, 'ac-key', KEY)
  expect(disabled(rig)).toBe(false)
  chip(rig, 'ac-kind', 'openai')
  expect(disabled(rig)).toBe(true)
  type(rig, 'ac-url', URL)
  expect(disabled(rig)).toBe(false)
})

test('saving gemini sends kind gemini with the key and no address', async () => {
  const rig = await opened()
  chip(rig, 'ac-kind', 'gemini')
  type(rig, 'ac-name', ' g ')
  type(rig, 'ac-key', KEY)
  reply(rig, { ok: true })
  rig.press('ac-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'connection.save', kind: 'gemini', label: 'g', key: KEY }])
})

test('saving openai compatible sends the address, the optional context and the optional key', async () => {
  const rig = await opened()
  chip(rig, 'ac-kind', 'openai')
  type(rig, 'ac-name', 'local')
  type(rig, 'ac-url', ` ${URL} `)
  reply(rig, { ok: true })
  rig.press('ac-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'connection.save', kind: 'openai', label: 'local', baseUrl: URL }])
})

test('openai compatible with context and key sends both', async () => {
  const rig = await opened()
  chip(rig, 'ac-kind', 'openai')
  type(rig, 'ac-name', 'local')
  type(rig, 'ac-url', URL)
  type(rig, 'ac-context', '32768')
  type(rig, 'ac-key', KEY)
  reply(rig, { ok: true })
  rig.press('ac-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'connection.save', kind: 'openai', label: 'local', baseUrl: URL, context: 32768, key: KEY }])
})

test('changing the kind clears the error and keeps the key', async () => {
  const rig = await opened()
  type(rig, 'ac-name', 'work')
  type(rig, 'ac-key', KEY)
  reply(rig, { ok: false, code: 'connection_key_rejected' })
  rig.press('ac-save')
  await flush()
  expect(rig.all('ac-error').length).toBe(1)
  chip(rig, 'ac-kind', 'gemini')
  expect(rig.all('ac-error').length).toBe(0)
  expect((rig.one('ac-key') as HTMLInputElement).value).toBe(KEY)
})
