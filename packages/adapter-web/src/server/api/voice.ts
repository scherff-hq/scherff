import { randomUUID } from 'node:crypto'
import type { AdapterKv } from '@scherff/sdk'
import { VOICE_MAX_BYTES, voiceConfigPatchSchema, voiceServerInputSchema } from '@scherff/client/schemas'
import { z } from 'zod'
import { createVoiceRelay } from '../voice/relay'
import type { VoiceRelayError } from '../voice/relay'
import { createVoiceStore } from '../voice/store'
import type { VoiceStore } from '../voice/store'
import { badRequest, fail, readJson } from './http'
import type { Route } from './routes'

const ENVELOPE_SLACK = 64 * 1024
const SAMPLE_RATE = 16000
const HEADER_BYTES = 44

const removeSchema = z.object({ id: z.string().min(1) })

export interface VoiceDeps {
  kv: AdapterKv
  fetch?: typeof fetch
  now?: () => number
  newId?: () => string
}

function silentWav(): Blob {
  const data = SAMPLE_RATE * 2
  const buffer = new ArrayBuffer(HEADER_BYTES + data)
  const view = new DataView(buffer)
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + data, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, data, true)
  return new Blob([buffer], { type: 'audio/wav' })
}

function relayFailure(result: VoiceRelayError): Response {
  if (result.error === 'none') return fail(404, { code: 'voice_off' })
  if (result.error === 'rejected') return fail(422, { code: 'voice_rejected' })
  return fail(502, { code: 'voice_failed' })
}

function tooLarge(): Response {
  return fail(413, { code: 'file_too_large', params: { max: VOICE_MAX_BYTES } })
}

function configRoutes(store: VoiceStore): Route[] {
  return [
    { method: 'GET', path: 'api/voice/config', handle: async () => Response.json(await store.view()) },
    {
      method: 'POST',
      path: 'api/voice/servers/add',
      async handle({ request }) {
        const body = await readJson(request, voiceServerInputSchema)
        return body instanceof Response ? body : Response.json(await store.add(body))
      },
    },
    {
      method: 'POST',
      path: 'api/voice/servers/remove',
      async handle({ request }) {
        const body = await readJson(request, removeSchema)
        return body instanceof Response ? body : Response.json(await store.remove(body.id))
      },
    },
    {
      method: 'POST',
      path: 'api/voice/config',
      async handle({ request }) {
        const body = await readJson(request, voiceConfigPatchSchema)
        return body instanceof Response ? body : Response.json(await store.patch(body))
      },
    },
  ]
}

export function voiceRoutes(deps: VoiceDeps): Route[] {
  const store: VoiceStore = createVoiceStore(deps.kv, deps.newId ?? randomUUID)
  const relay = createVoiceRelay({ fetch: deps.fetch ?? globalThis.fetch, now: deps.now ?? Date.now })

  async function run(audio: Blob, name: string, only?: string): Promise<Response> {
    const config = await store.view()
    const all = await store.servers()
    const servers = only === undefined ? all : all.filter((s) => s.id === only)
    const result = await relay.transcribe(audio, name, servers, { language: config.language, prompt: config.prompt })
    return 'error' in result ? relayFailure(result) : Response.json(result)
  }

  return [
    {
      method: 'GET',
      path: 'api/voice/status',
      handle: async () => Response.json({ enabled: await store.enabled() }),
    },
    {
      method: 'POST',
      path: 'api/voice/transcribe',
      async handle({ request }) {
        if (Number(request.headers.get('content-length') ?? '0') > VOICE_MAX_BYTES + ENVELOPE_SLACK) return tooLarge()
        let form: FormData
        try {
          form = await request.formData()
        } catch {
          return badRequest()
        }
        const file = form.get('file')
        if (!(file instanceof File)) return badRequest()
        if (file.size > VOICE_MAX_BYTES) return tooLarge()
        return run(file, file.name === '' ? 'audio' : file.name)
      },
    },
    ...configRoutes(store),
    {
      method: 'POST',
      path: 'api/voice/servers/test',
      async handle({ request }) {
        const body = await readJson(request, removeSchema)
        if (body instanceof Response) return body
        if (!(await store.servers()).some((s) => s.id === body.id)) return fail(404, { code: 'bad_request' })
        return run(silentWav(), 'silence.wav', body.id)
      },
    },
  ]
}
