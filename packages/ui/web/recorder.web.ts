import type { RecordedAudio } from '@scherff/client'
import type { VoiceRecorder } from '../src/host'

const CANDIDATES = [
  { type: 'audio/webm;codecs=opus', name: 'voice.webm' },
  { type: 'audio/mp4', name: 'voice.m4a' },
]

interface Live {
  recorder: MediaRecorder
  stream: MediaStream
  chunks: Blob[]
  startedAt: number
  type: string
  name: string
}

function supported(): { type: string; name: string } | undefined {
  return CANDIDATES.find((candidate) => MediaRecorder.isTypeSupported(candidate.type))
}

function release(live: Live): void {
  for (const track of live.stream.getTracks()) track.stop()
}

export function webRecorder(): VoiceRecorder | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof navigator === 'undefined' || !('mediaDevices' in navigator)) return undefined
  let live: Live | undefined
  return {
    async start() {
      const format = supported()
      if (format === undefined) return 'denied'
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch {
        return 'denied'
      }
      const recorder = new MediaRecorder(stream, { mimeType: format.type })
      const chunks: Blob[] = []
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      })
      live = { recorder, stream, chunks, startedAt: Date.now(), type: format.type.split(';')[0] ?? format.type, name: format.name }
      recorder.start()
      return 'ok'
    },
    stop() {
      const current = live
      live = undefined
      if (current === undefined) return Promise.reject(new Error('not recording'))
      return new Promise<RecordedAudio>((resolve) => {
        current.recorder.addEventListener('stop', () => {
          release(current)
          resolve({
            name: current.name,
            type: current.type,
            durationMs: Date.now() - current.startedAt,
            blob: new Blob(current.chunks, { type: current.type }),
          })
        })
        current.recorder.stop()
      })
    },
    cancel() {
      const current = live
      live = undefined
      if (current === undefined) return
      if (current.recorder.state !== 'inactive') current.recorder.stop()
      release(current)
    },
  }
}
