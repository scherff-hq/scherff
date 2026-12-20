import { afterAll, afterEach, expect, spyOn, test } from 'bun:test'
import { en } from '@scherff/client'
import type { RecordedAudio } from '@scherff/client'
import type { VoiceRecorder } from '../../src/host'
import { installDom } from '../dom'
import { chatRig, CONV, flush, ulid } from './support'
import { click, input, intentsOf, type } from '../write/support'

const audio: RecordedAudio = { name: 'voice.webm', type: 'audio/webm', durationMs: 4000 }
const spoken = { text: 'spoken words', server: 's', fallback: false, ms: 500 }

let now = 1_000_000
const clock = spyOn(Date, 'now').mockImplementation(() => now)
afterEach(() => {
  now = 1_000_000
})

function recorderOf(start: 'ok' | 'denied' = 'ok'): VoiceRecorder {
  return { start: () => Promise.resolve(start), stop: () => Promise.resolve(audio), cancel: () => undefined }
}

function voiceRig(options: { recorder?: VoiceRecorder | null; enabled?: boolean } = {}) {
  installDom()
  const recorder = options.recorder === undefined ? recorderOf() : options.recorder
  const rig = chatRig({ host: recorder === null ? {} : { recorder } })
  rig.fake.on('GET', 'voice/status', () => ({ body: { enabled: options.enabled ?? true } }))
  rig.voice.value = spoken
  return rig
}

test('mic hidden without recorder', async () => {
  const rig = voiceRig({ recorder: null })
  await rig.open(CONV)
  await flush()
  expect(rig.view.queryByTestId('composer-voice')).toBeNull()
  expect(rig.view.queryByTestId('composer-voice-auto')).toBeNull()
  expect(rig.fake.calls.some((call) => call.path === 'voice/status')).toBe(false)
})

test('mic hidden when status disabled', async () => {
  const rig = voiceRig({ enabled: false })
  await rig.open(CONV)
  await flush()
  expect(rig.view.queryByTestId('composer-voice')).toBeNull()
  expect(rig.view.getByTestId('composer-send')).toBeTruthy()
})

test('mic and auto switch show next to send with their labels', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  expect(rig.view.getByTestId('composer-voice').getAttribute('aria-label')).toBe(en['voice.record'])
  expect(rig.view.getByTestId('composer-voice-auto').getAttribute('aria-label')).toBe(en['voice.auto'])
})

test('spoken text is appended with one space to existing composer text and not sent', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  type(rig, 'typed words ')
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  expect(rig.view.getByTestId('composer-voice').getAttribute('aria-label')).toBe(en['voice.stop'])
  now += 4000
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  expect(input(rig).value).toBe('typed words spoken words')
  expect(intentsOf(rig)).toEqual([])
})

test('auto switch sends the spoken text', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  click(rig.view.getByTestId('composer-voice-auto'))
  await flush()
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  now += 4000
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  expect(intentsOf(rig).at(-1)).toMatchObject({ type: 'userMessage', conversationId: ulid(CONV), text: 'spoken words' })
})

test('text spoken in one conversation lands in its draft after switching, never sent or shown in the other', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  click(rig.view.getByTestId('composer-voice-auto'))
  await flush()
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  now += 4000
  let release = (): void => undefined
  rig.voice.wait = new Promise<void>((resolve) => {
    release = resolve
  })
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  await rig.open(2)
  await flush()
  release()
  await flush()
  expect(rig.state.drafts.get(ulid(CONV))).toBe('spoken words')
  expect(input(rig).value).toBe('')
  expect(intentsOf(rig)).toEqual([])
  await rig.open(CONV)
  await flush()
  expect(input(rig).value).toBe('spoken words')
})

test('denied shows a line and keeps the typed text', async () => {
  const rig = voiceRig({ recorder: recorderOf('denied') })
  await rig.open(CONV)
  await flush()
  type(rig, 'keep me')
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  expect(rig.toasts).toEqual([en['voice.denied']])
  expect(input(rig).value).toBe('keep me')
  expect(rig.view.getByTestId('composer-voice').getAttribute('aria-label')).toBe(en['voice.record'])
})

test('a rejected voice request shows the rejected text', async () => {
  const rig = voiceRig()
  rig.voice.value = { code: 'voice_rejected' }
  rig.voice.status = 422
  await rig.open(CONV)
  await flush()
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  now += 4000
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  expect(rig.toasts).toEqual(['The voice server rejected the request'])
  expect(input(rig).value).toBe('')
})

afterAll(() => {
  clock.mockRestore()
})
