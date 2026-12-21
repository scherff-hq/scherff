import { expect, test } from 'bun:test'
import { ApiFailure, setUiLocale } from '@scherff/client'
import type { RecordedAudio, Shown } from '@scherff/client'
import type { KeyValue, VoiceRecorder } from '../../src/host'
import { createVoiceControl, failureLine, joinText, MAX_RECORDING_MS } from '../../src/write/voice-control'

const audio: RecordedAudio = { name: 'voice.webm', type: 'audio/webm', durationMs: 3000 }
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function memory(initial: Record<string, string> = {}): KeyValue {
  const data = new Map(Object.entries(initial))
  return {
    get: (key) => Promise.resolve(data.get(key) ?? null),
    set: (key, value) => Promise.resolve(void data.set(key, value)),
    remove: (key) => Promise.resolve(void data.delete(key)),
    keys: () => Promise.resolve([...data.keys()]),
  }
}

function rig(options: { storage?: KeyValue; start?: 'ok' | 'denied'; transcribe?: () => Promise<unknown>; open?: string[] } = {}) {
  setUiLocale('en')
  const clock = { at: 10_000 }
  const drafts = new Map<string, string>()
  const submitted: string[] = []
  const said: string[] = []
  const timers: { run: () => void; ms: number; live: boolean }[] = []
  const recorder: VoiceRecorder & { cancelled: number } = {
    cancelled: 0,
    start: () => Promise.resolve(options.start ?? 'ok'),
    stop: () => Promise.resolve(audio),
    cancel() {
      recorder.cancelled += 1
    },
  }
  const open = options.open ?? ['a']
  const control = createVoiceControl({
    client: { transcribe: (options.transcribe ?? (() => Promise.resolve({ text: ' hello ', server: 's', fallback: false, ms: 900 }))) as never },
    recorder,
    composerFor: (id) => ({
      append: (text) => void drafts.set(id, joinText(drafts.get(id) ?? '', text)),
      submit: () => void submitted.push(id),
    }),
    isOpen: (id) => open.includes(id),
    storage: options.storage ?? memory(),
    now: () => clock.at,
    schedule: (run, ms) => {
      const entry = { run, ms, live: true }
      timers.push(entry)
      return () => {
        entry.live = false
      }
    },
    say: (line: Shown) => void said.push(String(line)),
    locale: () => 'en',
  })
  return { control, clock, drafts, submitted, said, timers, recorder, open }
}

async function speak(r: ReturnType<typeof rig>, id: string, seconds: number): Promise<void> {
  r.control.press(id)
  await settle()
  r.clock.at += seconds * 1000
  r.control.press(id)
  await settle()
}

test('appends with one space to existing text', async () => {
  const r = rig()
  r.drafts.set('a', 'first part  ')
  await speak(r, 'a', 3)
  expect(r.drafts.get('a')).toBe('first part hello')
  expect(r.control.snapshot().state.kind).toBe('idle')
  expect(joinText('', 'x')).toBe('x')
})

test('voice result after session switch lands in origin draft', async () => {
  const r = rig({ open: [] })
  r.control.snapshot()
  r.control.toggleAuto()
  await speak(r, 'a', 3)
  expect(r.drafts.get('a')).toBe('hello')
  expect(r.drafts.has('b')).toBe(false)
  expect(r.submitted).toEqual([])
})

test('auto on submits in same session', async () => {
  const r = rig()
  r.control.toggleAuto()
  await speak(r, 'a', 3)
  expect(r.drafts.get('a')).toBe('hello')
  expect(r.submitted).toEqual(['a'])
})

test('auto off never submits', async () => {
  const r = rig()
  await speak(r, 'a', 3)
  expect(r.submitted).toEqual([])
})

test('short recording shows unclear', async () => {
  const r = rig()
  await speak(r, 'a', 0.5)
  expect(r.said).toEqual(['Could not understand the audio'])
  expect(r.drafts.size).toBe(0)
  expect(r.control.snapshot().state).toEqual({ kind: 'error', code: 'unclear' })
})

test('empty result shows unclear and sends nothing', async () => {
  const r = rig({ transcribe: () => Promise.resolve({ text: '  ', server: 's', fallback: false, ms: 10 }) })
  r.control.toggleAuto()
  await speak(r, 'a', 3)
  expect(r.said).toEqual(['Could not understand the audio'])
  expect(r.submitted).toEqual([])
})

test('denied shows line and keeps text', async () => {
  const r = rig({ start: 'denied' })
  r.drafts.set('a', 'kept')
  r.control.press('a')
  await settle()
  expect(r.said).toEqual(['Microphone permission was not given'])
  expect(r.drafts.get('a')).toBe('kept')
  expect(r.control.snapshot().state).toEqual({ kind: 'error', code: 'denied' })
})

test('server codes map to their notice lines and a plain failure to the voice line', async () => {
  const off = rig({ transcribe: () => Promise.reject(new ApiFailure(409, 'voice_off')) })
  await speak(off, 'a', 3)
  expect(off.said).toEqual(['Voice input is off'])
  const rejected = rig({ transcribe: () => Promise.reject(new ApiFailure(422, 'voice_rejected')) })
  await speak(rejected, 'a', 3)
  expect(rejected.said).toEqual(['The voice server rejected the request'])
  const large = rig({ transcribe: () => Promise.reject(new ApiFailure(413, 'file_too_large')) })
  await speak(large, 'a', 3)
  expect(large.said).toEqual(['⚠️ The recording is too large (at most 10 MB)'])
  expect(String(failureLine('tr', new ApiFailure(413, 'file_too_large')))).toBe('⚠️ Kayıt çok büyük (en fazla 10 MB)')
  const broken = rig({ transcribe: () => Promise.reject(new Error('network')) })
  await speak(broken, 'a', 3)
  expect(broken.said).toEqual(['Voice input did not work'])
  expect(broken.drafts.size).toBe(0)
})

test('a fallback result adds a small note with seconds', async () => {
  const r = rig({ transcribe: () => Promise.resolve({ text: 'hi', server: 's', fallback: true, ms: 4200 }) })
  await speak(r, 'a', 3)
  expect(r.said).toEqual(['backup server (4 s)'])
  expect(r.drafts.get('a')).toBe('hi')
})

test('auto flag persists', async () => {
  const storage = memory()
  const first = rig({ storage })
  first.control.toggleAuto()
  await settle()
  const second = rig({ storage })
  await settle()
  expect(second.control.snapshot().auto).toBe(true)
  second.control.toggleAuto()
  await settle()
  expect(rig({ storage }).control.snapshot().auto).toBe(false)
})

test('recording stops by itself at 300 seconds', async () => {
  const r = rig()
  r.control.press('a')
  await settle()
  expect(r.timers.map((timer) => timer.ms)).toEqual([MAX_RECORDING_MS])
  r.clock.at += MAX_RECORDING_MS
  r.timers[0]?.run()
  await settle()
  expect(r.drafts.get('a')).toBe('hello')
})

test('cancel drops the recording and another conversation cannot stop it', async () => {
  const r = rig()
  r.control.press('a')
  await settle()
  r.control.press('b')
  await settle()
  expect(r.control.snapshot().state.kind).toBe('recording')
  r.control.cancel()
  expect(r.recorder.cancelled).toBe(1)
  expect(r.timers[0]?.live).toBe(false)
  expect(r.control.snapshot().state.kind).toBe('idle')
})

test('a cancelled transcription never touches the next one', async () => {
  const waiting: ((value: unknown) => void)[] = []
  const r = rig({ transcribe: () => new Promise((resolve) => waiting.push(resolve)) })
  r.control.toggleAuto()
  await speak(r, 'a', 3)
  expect(r.control.snapshot().state.kind).toBe('working')
  r.control.cancel()
  expect(r.control.snapshot().state.kind).toBe('idle')
  await speak(r, 'a', 3)
  waiting[0]?.({ text: 'old', server: 's', fallback: false, ms: 1 })
  await settle()
  expect(r.control.snapshot().state.kind).toBe('working')
  expect(r.drafts.size).toBe(0)
  waiting[1]?.({ text: 'new', server: 's', fallback: false, ms: 1 })
  await settle()
  expect(r.drafts.get('a')).toBe('new')
  expect(r.submitted).toEqual(['a'])
  expect(r.said).toEqual([])
})

test('letting go finishes the recording', async () => {
  const r = rig()
  r.control.press('a')
  await settle()
  r.clock.at += 3000
  r.control.release()
  await settle()
  expect(r.drafts.get('a')).toBe('hello')
})

test('letting go before the microphone opens drops the recording', async () => {
  const r = rig()
  r.control.press('a')
  r.control.release()
  await settle()
  expect(r.recorder.cancelled).toBe(1)
  expect(r.control.snapshot().state.kind).toBe('idle')
  expect(r.said).toEqual([])
  await speak(r, 'a', 3)
  expect(r.drafts.get('a')).toBe('hello')
})
