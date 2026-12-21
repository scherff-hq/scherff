import { ApiFailure, VOICE_MAX_BYTES, notice, translate, ui } from '@scherff/client'
import type { ApiClient, RecordedAudio, Shown } from '@scherff/client'
import { NOTICE_CODES } from '@scherff/sdk/browser'
import type { Locale, NoticeCode } from '@scherff/sdk/browser'
import type { KeyValue, VoiceRecorder } from '../host'

const VOICE_AUTO_KEY = 'voice.auto'
export const MAX_RECORDING_MS = 300_000
const MIN_RECORDING_MS = 1_000

type VoiceState =
  | { kind: 'idle' }
  | { kind: 'recording'; startedAt: number; conversationId: string }
  | { kind: 'working'; conversationId: string }
  | { kind: 'error'; code: string }

interface VoiceSnapshot {
  state: VoiceState
  auto: boolean
}

export interface VoiceComposer {
  append: (text: string) => void
  submit: () => void
}

export interface VoiceDeps {
  client: Pick<ApiClient, 'transcribe'>
  recorder: VoiceRecorder
  composerFor: (conversationId: string) => VoiceComposer
  isOpen: (conversationId: string) => boolean
  storage: KeyValue
  now: () => number
  schedule: (run: () => void, ms: number) => () => void
  say: (line: Shown) => void
  locale: () => Locale
}

export interface VoiceControl {
  snapshot: () => VoiceSnapshot
  subscribe: (listener: () => void) => () => void
  press: (conversationId: string) => void
  release: () => void
  cancel: () => void
  toggleAuto: () => void
  dispose: () => void
}

const KNOWN: ReadonlySet<string> = new Set(NOTICE_CODES)

export function joinText(existing: string, spoken: string): string {
  const head = existing.trimEnd()
  return head === '' ? spoken : `${head} ${spoken}`
}

const VOICE_MAX_MB = VOICE_MAX_BYTES / (1024 * 1024)

function noticeLine(locale: Locale, code: string): Shown {
  if (code === 'file_too_large') return translate(locale, 'voice.tooLarge', { mb: VOICE_MAX_MB })
  return notice(locale, code as NoticeCode)
}

export function failureLine(locale: Locale, error: unknown): Shown {
  if (error instanceof ApiFailure && KNOWN.has(error.code)) return noticeLine(locale, error.code)
  return ui('voice.failed')
}

function lineOf(deps: VoiceDeps, code: string): Shown {
  if (code === 'unclear') return ui('voice.unclear')
  if (code === 'denied') return ui('voice.denied')
  if (KNOWN.has(code)) return noticeLine(deps.locale(), code)
  return ui('voice.failed')
}

interface Core {
  deps: VoiceDeps
  state: VoiceState
  auto: boolean
  starting: boolean
  released: boolean
  job: number
  stopTimer: (() => void) | undefined
  listeners: Set<() => void>
  cached: VoiceSnapshot | undefined
}

function emit(core: Core): void {
  core.cached = undefined
  for (const listener of [...core.listeners]) listener()
}

function set(core: Core, state: VoiceState): void {
  core.state = state
  emit(core)
}

function fail(core: Core, code: string): void {
  set(core, { kind: 'error', code })
  core.deps.say(lineOf(core.deps, code))
}

function clearTimer(core: Core): void {
  core.stopTimer?.()
  core.stopTimer = undefined
}

function codeOf(error: unknown): string {
  return error instanceof ApiFailure ? error.code : 'failed'
}

async function transcribe(core: Core, audio: RecordedAudio, origin: string, job: number): Promise<void> {
  const { deps } = core
  try {
    const result = await deps.client.transcribe(audio)
    if (core.job !== job) return
    const text = result.text.trim()
    if (text === '') {
      fail(core, 'unclear')
      return
    }
    const target = deps.composerFor(origin)
    target.append(text)
    set(core, { kind: 'idle' })
    if (result.fallback) deps.say(ui('voice.fallback', { seconds: Math.max(1, Math.round(result.ms / 1000)) }))
    if (core.auto && deps.isOpen(origin)) target.submit()
  } catch (error) {
    if (core.job === job) fail(core, codeOf(error))
  }
}

async function finish(core: Core): Promise<void> {
  const { state, deps } = core
  if (state.kind !== 'recording') return
  clearTimer(core)
  const { startedAt, conversationId } = state
  core.job += 1
  const job = core.job
  set(core, { kind: 'working', conversationId })
  let audio: RecordedAudio
  try {
    audio = await deps.recorder.stop()
  } catch {
    if (core.job === job) fail(core, 'failed')
    return
  }
  if (core.job !== job) return
  if (deps.now() - startedAt < MIN_RECORDING_MS) {
    fail(core, 'unclear')
    return
  }
  await transcribe(core, audio, conversationId, job)
}

function letGoEarly(core: Core): boolean {
  return core.released
}

async function begin(core: Core, conversationId: string): Promise<void> {
  const { deps } = core
  core.starting = true
  core.released = false
  let started: 'ok' | 'denied'
  try {
    started = await deps.recorder.start()
  } catch {
    core.starting = false
    fail(core, 'denied')
    return
  }
  core.starting = false
  if (started === 'denied') {
    fail(core, 'denied')
    return
  }
  if (letGoEarly(core)) {
    deps.recorder.cancel()
    return
  }
  set(core, { kind: 'recording', startedAt: deps.now(), conversationId })
  core.stopTimer = deps.schedule(() => {
    void finish(core)
  }, MAX_RECORDING_MS)
}

function press(core: Core, conversationId: string): void {
  const { state } = core
  if (core.starting || state.kind === 'working') return
  if (state.kind === 'recording') {
    if (state.conversationId === conversationId) void finish(core)
    return
  }
  void begin(core, conversationId)
}

export function createVoiceControl(deps: VoiceDeps): VoiceControl {
  const core: Core = {
    deps,
    state: { kind: 'idle' },
    auto: false,
    starting: false,
    released: false,
    job: 0,
    stopTimer: undefined,
    listeners: new Set(),
    cached: undefined,
  }
  void deps.storage.get(VOICE_AUTO_KEY).then((stored) => {
    if (stored !== '1' || core.auto) return
    core.auto = true
    emit(core)
  })
  return {
    snapshot() {
      core.cached ??= { state: core.state, auto: core.auto }
      return core.cached
    },
    subscribe(listener) {
      core.listeners.add(listener)
      return () => {
        core.listeners.delete(listener)
      }
    },
    press: (conversationId) => {
      press(core, conversationId)
    },
    release() {
      core.released = true
      void finish(core)
    },
    cancel() {
      if (core.state.kind === 'working') {
        core.job += 1
        set(core, { kind: 'idle' })
        return
      }
      if (core.state.kind !== 'recording') return
      clearTimer(core)
      deps.recorder.cancel()
      set(core, { kind: 'idle' })
    },
    toggleAuto() {
      core.auto = !core.auto
      void deps.storage.set(VOICE_AUTO_KEY, core.auto ? '1' : '0')
      emit(core)
    },
    dispose() {
      if (core.state.kind === 'recording') {
        clearTimer(core)
        deps.recorder.cancel()
      }
      core.listeners.clear()
    },
  }
}
