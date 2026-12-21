import { fireEvent } from '@testing-library/react'
import { afterAll, afterEach, expect, spyOn, test } from 'bun:test'
import { en } from '@scherff/client'
import type { RecordedAudio } from '@scherff/client'
import type { VoiceRecorder } from '../../src/host'
import { installDom } from '../dom'
import { chatRig, CONV, flush, ulid } from './support'
import { act, click, input, intentsOf, type } from '../write/support'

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

function voiceRig(options: { recorder?: VoiceRecorder | null; enabled?: boolean; platform?: 'android' } = {}) {
  installDom()
  const recorder = options.recorder === undefined ? recorderOf() : options.recorder
  const rig = chatRig({ host: { ...(recorder === null ? {} : { recorder }), ...(options.platform === undefined ? {} : { platform: options.platform }) } })
  rig.fake.on('GET', 'voice/status', () => ({ body: { enabled: options.enabled ?? true } }))
  rig.voice.value = spoken
  return rig
}

async function hold(node: HTMLElement): Promise<void> {
  act(() => {
    fireEvent.touchStart(node, { touches: [{ identifier: 1, target: node }], changedTouches: [{ identifier: 1, target: node }] })
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
}

function lift(node: HTMLElement): void {
  act(() => {
    fireEvent.touchEnd(node, { touches: [], changedTouches: [{ identifier: 1, target: node }] })
  })
}

const mic = (rig: ReturnType<typeof voiceRig>): HTMLElement => rig.view.getByTestId('composer-voice')

function stop(rig: ReturnType<typeof voiceRig>): void {
  const node = mic(rig)
  act(() => {
    fireEvent.touchStart(node, { touches: [{ identifier: 1, target: node }], changedTouches: [{ identifier: 1, target: node }] })
  })
  lift(node)
  click(node)
}

async function record(rig: ReturnType<typeof voiceRig>): Promise<void> {
  await hold(mic(rig))
  lift(mic(rig))
  await flush()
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

test('the mic carries the automatic sending badge next to send', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  expect(mic(rig).getAttribute('aria-label')).toBe(en['voice.hold'])
  expect(rig.view.getByTestId('composer-voice-badge').getAttribute('data-on')).toBe('false')
  click(mic(rig))
  await flush()
  expect(rig.view.getByTestId('composer-voice-badge').getAttribute('data-on')).toBe('true')
  expect(rig.view.queryByTestId('composer-voice-recording')).toBeNull()
})

test('on the web the recording goes on after letting go, shows its time, and a click ends it', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  await record(rig)
  expect(mic(rig).getAttribute('aria-label')).toBe(en['voice.stop'])
  expect(rig.view.getByTestId('composer-voice-recording').textContent).toBe('Recording 0:00')
  expect(rig.view.queryByTestId('composer-send')).toBeNull()
  expect(getComputedStyle(rig.view.getByTestId('composer-send-space')).width).toBe('40px')
  now += 7000
  await act(() => new Promise((resolve) => setTimeout(resolve, 1100)))
  expect(rig.view.getByTestId('composer-voice-recording').textContent).toBe('Recording 0:07')
  stop(rig)
  await flush()
  expect(rig.view.queryByTestId('composer-voice-recording')).toBeNull()
  expect(input(rig).value).toBe('spoken words')
})

test('the recording can be dropped on the web', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  await record(rig)
  now += 4000
  click(rig.view.getByTestId('composer-voice-cancel'))
  await flush()
  expect(rig.view.queryByTestId('composer-voice-recording')).toBeNull()
  expect(input(rig).value).toBe('')
})

test('leaving the conversation stops the recording and keeps its text in the draft', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  click(mic(rig))
  await flush()
  await record(rig)
  now += 4000
  await rig.open(2)
  await flush()
  expect(rig.view.queryByTestId('composer-voice-recording')).toBeNull()
  expect(rig.state.drafts.get(ulid(CONV))).toBe('spoken words')
  expect(input(rig).value).toBe('')
  expect(intentsOf(rig)).toEqual([])
})

test('spoken text is appended with one space to existing composer text and not sent', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  type(rig, 'typed words ')
  await record(rig)
  expect(mic(rig).getAttribute('aria-label')).toBe(en['voice.stop'])
  now += 4000
  stop(rig)
  await flush()
  expect(input(rig).value).toBe('typed words spoken words')
  expect(intentsOf(rig)).toEqual([])
})

test('auto switch sends the spoken text', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  click(mic(rig))
  await flush()
  await record(rig)
  now += 4000
  stop(rig)
  await flush()
  expect(intentsOf(rig).at(-1)).toMatchObject({ type: 'userMessage', conversationId: ulid(CONV), text: 'spoken words' })
})

test('text spoken in one conversation lands in its draft after switching, never sent or shown in the other', async () => {
  const rig = voiceRig()
  await rig.open(CONV)
  await flush()
  click(mic(rig))
  await flush()
  await record(rig)
  now += 4000
  let release = (): void => undefined
  rig.voice.wait = new Promise<void>((resolve) => {
    release = resolve
  })
  stop(rig)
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

async function working(rig: ReturnType<typeof voiceRig>): Promise<() => void> {
  let release = (): void => undefined
  rig.voice.wait = new Promise<void>((resolve) => {
    release = resolve
  })
  await rig.open(CONV)
  await flush()
  type(rig, 'typed words')
  await record(rig)
  now += 4000
  stop(rig)
  await flush()
  return release
}

test('the whole input row turns into a working area until the text arrives', async () => {
  const rig = voiceRig()
  const release = await working(rig)
  expect(rig.view.getByTestId('composer-voice-working').textContent).toContain(en['voice.working'])
  expect(rig.view.getByTestId('composer-voice-cancel')).toBeTruthy()
  expect(input(rig).readOnly).toBe(true)
  expect(getComputedStyle(input(rig)).display).toBe('none')
  for (const id of ['composer-attach', 'composer-voice', 'composer-voice-auto', 'composer-send']) expect(rig.view.queryByTestId(id)).toBeNull()
  release()
  await flush()
  expect(rig.view.queryByTestId('composer-voice-working')).toBeNull()
  expect(input(rig).readOnly).toBe(false)
  expect(getComputedStyle(input(rig)).display).not.toBe('none')
  expect(input(rig).value).toBe('typed words spoken words')
  expect(rig.view.getByTestId('composer-send')).toBeTruthy()
})

test('cancelling while working gives the input back and drops the late text', async () => {
  const rig = voiceRig()
  const release = await working(rig)
  click(rig.view.getByTestId('composer-voice-cancel'))
  await flush()
  expect(rig.view.queryByTestId('composer-voice-working')).toBeNull()
  expect(input(rig).readOnly).toBe(false)
  release()
  await flush()
  expect(input(rig).value).toBe('typed words')
  expect(rig.toasts).toEqual([])
})

test('another conversation keeps its input while a recording is being transcribed', async () => {
  const rig = voiceRig()
  const release = await working(rig)
  await rig.open(2)
  await flush()
  expect(rig.view.queryByTestId('composer-voice-working')).toBeNull()
  expect(input(rig).readOnly).toBe(false)
  release()
  await flush()
})

test('on the phone a tap on the mic switches automatic sending and never records', async () => {
  const rig = voiceRig({ platform: 'android' })
  await rig.open(CONV)
  await flush()
  expect(rig.view.queryByTestId('composer-voice-auto')).toBeNull()
  const badge = () => rig.view.getByTestId('composer-voice-badge')
  expect(badge().textContent).toBe('A')
  expect(badge().getAttribute('data-on')).toBe('false')
  click(rig.view.getByTestId('composer-voice'))
  await flush()
  expect(badge().getAttribute('data-on')).toBe('true')
  expect(rig.voice.wait).toBeUndefined()
  expect(rig.fake.calls.some((call) => call.path === 'voice/transcribe')).toBe(false)
})

test('on the phone holding the mic records and lifting the finger turns it into text', async () => {
  const rig = voiceRig({ platform: 'android' })
  await rig.open(CONV)
  await flush()
  await hold(mic(rig))
  await flush()
  expect(rig.view.getByTestId('composer-voice-recording').textContent).toBe('Recording 0:00 · let go when done')
  now += 4000
  expect(input(rig).value).toBe('')
  lift(mic(rig))
  await flush()
  expect(input(rig).value).toBe('spoken words')
  expect(rig.view.getByTestId('composer-voice-badge').getAttribute('data-on')).toBe('false')
})

test('on the phone lifting a finger that landed on the badge still ends the recording', async () => {
  const rig = voiceRig({ platform: 'android' })
  await rig.open(CONV)
  await flush()
  const badge = rig.view.getByTestId('composer-voice-badge')
  await hold(badge)
  await flush()
  now += 4000
  expect(rig.view.getByTestId('composer-voice-recording')).toBeTruthy()
  lift(badge)
  await flush()
  expect(rig.view.queryByTestId('composer-voice-recording')).toBeNull()
  expect(input(rig).value).toBe('spoken words')
})

test('on the phone a tap ends a recording whose finger lift was lost', async () => {
  const rig = voiceRig({ platform: 'android' })
  await rig.open(CONV)
  await flush()
  await hold(mic(rig))
  await flush()
  now += 4000
  stop(rig)
  await flush()
  expect(rig.view.queryByTestId('composer-voice-recording')).toBeNull()
  expect(input(rig).value).toBe('spoken words')
  expect(rig.view.getByTestId('composer-voice-badge').getAttribute('data-on')).toBe('false')
})

test('denied shows a line and keeps the typed text', async () => {
  const rig = voiceRig({ recorder: recorderOf('denied') })
  await rig.open(CONV)
  await flush()
  type(rig, 'keep me')
  await record(rig)
  expect(rig.toasts).toEqual([en['voice.denied']])
  expect(input(rig).value).toBe('keep me')
  expect(rig.view.getByTestId('composer-voice').getAttribute('aria-label')).toBe(en['voice.hold'])
})

test('a rejected voice request shows the rejected text', async () => {
  const rig = voiceRig()
  rig.voice.value = { code: 'voice_rejected' }
  rig.voice.status = 422
  await rig.open(CONV)
  await flush()
  await record(rig)
  now += 4000
  stop(rig)
  await flush()
  expect(rig.toasts).toEqual(['The voice server rejected the request'])
  expect(input(rig).value).toBe('')
})

afterAll(() => {
  clock.mockRestore()
})
