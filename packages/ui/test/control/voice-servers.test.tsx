import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import { must } from '../list/support'
import { controlRig, flush } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const SERVERS = [
  { id: 's1', label: 'Home', url: 'https://one.example.test', keyHint: '••••abcd' },
  { id: 's2', label: 'Backup', url: 'https://two.example.test', keyHint: null },
]
const config = (servers = SERVERS) => ({ body: { servers, language: 'auto', prompt: '' } })

async function opened(servers = SERVERS): Promise<ControlRig> {
  const rig = await controlRig({ section: 'settings' })
  rig.fake.on('GET', 'voice/config', () => config(servers))
  rig.press('setting-voice-toggle')
  await flush()
  return rig
}

const type = (rig: ControlRig, id: string, value: string): void => {
  act(() => {
    fireEvent.change(rig.one(id), { target: { value } })
  })
}

test('add shows masked key', async () => {
  const rig = await opened([])
  rig.fake.on('POST', 'voice/servers/add', () => config([{ id: 's3', label: 'New', url: 'https://new.example.test', keyHint: '••••9999' }]))
  type(rig, 'voice-label', 'New')
  type(rig, 'voice-url', 'https://new.example.test')
  type(rig, 'voice-key', 'secret-key-9999')
  rig.press('voice-add-button')
  await flush()
  expect(rig.calls('voice/servers/add')[0]?.body).toEqual({ label: 'New', url: 'https://new.example.test', apiKey: 'secret-key-9999' })
  expect(rig.text('voice-server-key')).toBe('••••9999')
  expect((rig.one('voice-key') as HTMLInputElement).value).toBe('')
  expect(rig.view.container.textContent).not.toContain('secret-key-9999')
})

test('test shows ms', async () => {
  const rig = await opened()
  rig.fake.on('POST', 'voice/servers/test', () => ({ body: { text: 'hello', server: 's1', fallback: false, ms: 420 } }))
  rig.press(must(rig.all('voice-test')[0]))
  await flush()
  expect(rig.calls('voice/servers/test')[0]?.body).toEqual({ id: 's1' })
  expect(rig.text('voice-server-result')).toBe('420 ms: hello')
})

test('reorder calls patch with new order', async () => {
  const rig = await opened()
  rig.fake.on('POST', 'voice/config', () => config([...SERVERS].reverse()))
  rig.press(must(rig.all('voice-down')[0]))
  await flush()
  expect(rig.calls('voice/config').find((call) => call.method === 'POST')?.body).toEqual({ order: ['s2', 's1'] })
  expect(rig.all('voice-server-label').map((node) => node.textContent)).toEqual(['Backup', 'Home'])
})

test('language and word list are saved together and the privacy line is shown', async () => {
  const rig = await opened()
  rig.fake.on('POST', 'voice/config', () => ({ body: { servers: SERVERS, language: 'tr', prompt: 'Scherff' } }))
  type(rig, 'voice-language', 'tr')
  type(rig, 'voice-prompt', 'Scherff')
  rig.press('voice-save')
  await flush()
  expect(rig.calls('voice/config').find((call) => call.method === 'POST')?.body).toEqual({ language: 'tr', prompt: 'Scherff' })
  expect(rig.text('voice-privacy')).toBe(en['voice.privacy'])
})

test('remove drops the server from the list', async () => {
  const rig = await opened()
  rig.fake.on('POST', 'voice/servers/remove', () => config(SERVERS.slice(1)))
  rig.press(must(rig.all('voice-remove')[0]))
  await flush()
  expect(rig.calls('voice/servers/remove')[0]?.body).toEqual({ id: 's1' })
  expect(rig.all('voice-server').length).toBe(1)
})

test('a rejected request shows the rejected text', async () => {
  const rig = await opened()
  rig.fake.on('POST', 'voice/servers/test', () => ({ status: 422, body: { code: 'voice_rejected' } }))
  rig.press(must(rig.all('voice-test')[0]))
  await flush()
  expect(rig.toasts).toEqual(['The voice server rejected the request'])
})
