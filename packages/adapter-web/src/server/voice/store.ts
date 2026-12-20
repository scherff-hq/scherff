import { z } from 'zod'
import type { AdapterKv } from '@scherff/sdk'
import type { VoiceConfigPatch, VoiceConfigView, VoiceServerInput } from '@scherff/client/schemas'
import { voiceConfigPatchSchema, voiceConfigViewSchema, voiceServerInputSchema } from '@scherff/client/schemas'

const KEY = 'voice:config'

const storedSchema = z.object({
  servers: z.array(z.object({ id: z.string(), label: z.string(), url: z.string(), apiKey: z.string().optional() })),
  language: voiceConfigViewSchema.shape.language,
  prompt: voiceConfigViewSchema.shape.prompt,
})

type Stored = z.infer<typeof storedSchema>

export interface VoiceServer {
  id: string
  label: string
  url: string
  apiKey?: string | undefined
}

export interface VoiceStore {
  view(): Promise<VoiceConfigView>
  servers(): Promise<VoiceServer[]>
  add(input: VoiceServerInput): Promise<VoiceConfigView>
  remove(id: string): Promise<VoiceConfigView>
  patch(patch: VoiceConfigPatch): Promise<VoiceConfigView>
  enabled(): Promise<boolean>
}

function defaults(): Stored {
  return { servers: [], language: 'auto', prompt: '' }
}

function toView(config: Stored): VoiceConfigView {
  return {
    servers: config.servers.map((s) => ({
      id: s.id,
      label: s.label,
      url: s.url,
      keyHint: s.apiKey ? `••••${s.apiKey.slice(-4)}` : null,
    })),
    language: config.language,
    prompt: config.prompt,
  }
}

function reorder(servers: VoiceServer[], order: string[]): VoiceServer[] {
  const byId = new Map(servers.map((s) => [s.id, s]))
  const ordered: VoiceServer[] = []
  for (const id of order) {
    const found = byId.get(id)
    if (found) {
      ordered.push(found)
      byId.delete(id)
    }
  }
  return [...ordered, ...byId.values()]
}

export function createVoiceStore(kv: AdapterKv, newId: () => string): VoiceStore {
  async function load(): Promise<Stored> {
    const parsed = storedSchema.safeParse(await kv.get(KEY))
    return parsed.success ? parsed.data : defaults()
  }

  async function save(config: Stored): Promise<VoiceConfigView> {
    await kv.put(KEY, config)
    return toView(config)
  }

  return {
    async view() {
      return toView(await load())
    },
    async servers() {
      return (await load()).servers
    },
    async add(input) {
      const valid = voiceServerInputSchema.parse(input)
      const config = await load()
      const server: VoiceServer = { id: newId(), label: valid.label, url: valid.url }
      if (valid.apiKey) server.apiKey = valid.apiKey
      return save({ ...config, servers: [...config.servers, server] })
    },
    async remove(id) {
      const config = await load()
      return save({ ...config, servers: config.servers.filter((s) => s.id !== id) })
    },
    async patch(patch) {
      const valid = voiceConfigPatchSchema.parse(patch)
      const config = await load()
      const next = { ...config }
      if (valid.language !== undefined) next.language = valid.language
      if (valid.prompt !== undefined) next.prompt = valid.prompt
      if (valid.order !== undefined) next.servers = reorder(config.servers, valid.order)
      return save(next)
    },
    async enabled() {
      return (await load()).servers.length > 0
    },
  }
}
