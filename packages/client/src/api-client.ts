import type { Message } from '@scherff/sdk/browser'
import { API_HEADER, READ_TICK_API } from './api/version'
import type {
  Boot,
  Folder,
  FolderCreateRequest,
  FolderArrangeRequest,
  FolderUpdateRequest,
  FoldersState,
  IntentRequest,
  IntentResult,
  ListedDevice,
  PairLink,
  PastSession,
  TermOpenResult,
  TerminalInputBody,
  Prefs,
  PrefsPatch,
  VoiceConfigPatch,
  VoiceConfigView,
  VoiceResult,
  VoiceServerInput,
  VoiceStatus,
} from './api/schemas'

export interface UploadFields {
  conversation: string
  file: File
  caption: string | undefined
  image: boolean
}

export interface RecordedAudio {
  name: string
  type: string
  durationMs: number
  blob?: Blob
  uri?: string
}

export interface ApiDeps {
  fetch: typeof fetch
  base: string
  onUnauthorized?: () => void
  headers?: () => Record<string, string>
  form?: (fields: UploadFields) => FormData
  audioForm?: (audio: RecordedAudio) => FormData
}

export function webForm(fields: UploadFields): FormData {
  const form = new FormData()
  form.set('conversation', fields.conversation)
  form.set('file', fields.file, fields.file.name === '' ? 'file' : fields.file.name)
  if (fields.caption !== undefined && fields.caption !== '') form.set('caption', fields.caption)
  form.set('image', String(fields.image))
  return form
}

export function webAudioForm(audio: RecordedAudio): FormData {
  const form = new FormData()
  form.set('file', audio.blob ?? new Blob([], { type: audio.type }), audio.name === '' ? 'audio' : audio.name)
  return form
}

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`Request failed with ${String(status)}`)
  }

  get unauthorized(): boolean {
    return this.status === 401 && this.code === 'unauthorized'
  }
}

export interface ApiClient {
  boot(): Promise<Boot>
  messages(conversation: string, before?: string, limit?: number): Promise<Message[]>
  intent(request: IntentRequest): Promise<IntentResult>
  upload(conversationId: string, file: File, caption: string | undefined, image: boolean): Promise<IntentResult>
  prefs(): Promise<Prefs>
  setPrefs(patch: PrefsPatch): Promise<Prefs>
  folders(): Promise<FoldersState>
  createFolder(request: FolderCreateRequest): Promise<Folder>
  updateFolder(request: FolderUpdateRequest): Promise<Folder>
  removeFolder(id: string): Promise<void>
  arrangeFolders(request: FolderArrangeRequest): Promise<void>
  pastSessions(machine: string, cwd: string, limit?: number, provider?: string): Promise<PastSession[]>
  termOpen(conversationId: string): Promise<TermOpenResult>
  termInput(streamId: string, input: TerminalInputBody): Promise<IntentResult>
  termPing(streamId: string): Promise<void>
  termClose(streamId: string): Promise<void>
  devices(): Promise<ListedDevice[]>
  pairLink(): Promise<PairLink>
  revokeDevice(id: string): Promise<void>
  logout(): Promise<void>
  logoutAll(): Promise<void>
  registerPush(token: string): Promise<void>
  unregisterPush(): Promise<void>
  voiceStatus(): Promise<VoiceStatus>
  transcribe(audio: RecordedAudio): Promise<VoiceResult>
  voiceConfig(): Promise<VoiceConfigView>
  addVoiceServer(input: VoiceServerInput): Promise<VoiceConfigView>
  removeVoiceServer(id: string): Promise<VoiceConfigView>
  patchVoiceConfig(patch: VoiceConfigPatch): Promise<VoiceConfigView>
  testVoiceServer(id: string): Promise<VoiceResult>
  presence(visible: boolean, clientId: string, idleSeconds: number): Promise<void>
}

async function codeOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => undefined)) as { code?: unknown } | undefined
  return typeof body?.code === 'string' ? body.code : 'unknown'
}

async function read<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T
  } catch {
    throw new ApiFailure(response.ok ? 0 : response.status, response.ok ? 'network' : 'unknown')
  }
}

async function failure(response: Response, onUnauthorized: (() => void) | undefined): Promise<ApiFailure> {
  const error = new ApiFailure(response.status, await codeOf(response))
  if (error.unauthorized) onUnauthorized?.()
  return error
}

type Call = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T>

function termMethods(call: Call): Pick<ApiClient, 'termOpen' | 'termInput' | 'termPing' | 'termClose'> {
  const stream = async (path: string, streamId: string): Promise<void> => {
    await call<unknown>('POST', path, { streamId })
  }
  return {
    termOpen: (conversationId) => call<TermOpenResult>('POST', 'term/open', { conversationId }),
    termInput: (streamId, input) => call<IntentResult>('POST', 'term/input', { streamId, input }),
    termPing: (streamId) => stream('term/ping', streamId),
    termClose: (streamId) => stream('term/close', streamId),
  }
}

interface Transport {
  reach: (path: string, init: RequestInit) => Promise<Response>
  send: (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<Response>
  call: Call
  post: (path: string, body?: unknown) => Promise<void>
}

function transport(deps: ApiDeps): Transport {
  const url = (path: string): string => (path === 'logout' ? `${deps.base}logout` : `${deps.base}api/${path}`)

  async function reach(path: string, init: RequestInit): Promise<Response> {
    try {
      return await deps.fetch(url(path), init)
    } catch {
      throw new ApiFailure(0, 'network')
    }
  }

  async function send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    const extra = { ...deps.headers?.(), [API_HEADER]: String(READ_TICK_API) }
    const init: RequestInit =
      method === 'GET'
        ? { cache: 'no-store', headers: extra }
        : { method, headers: { ...extra, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }
    return reach(path, init)
  }

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const response = await send(method, path, body)
    if (!response.ok) throw await failure(response, deps.onUnauthorized)
    return read<T>(response)
  }

  async function post(path: string, body?: unknown): Promise<void> {
    await call<unknown>('POST', path, body)
  }

  return { reach, send, call, post }
}

function voiceMethods(
  deps: ApiDeps,
  { reach, call }: Pick<Transport, 'reach' | 'call'>,
): Pick<ApiClient, 'voiceStatus' | 'transcribe' | 'voiceConfig' | 'addVoiceServer' | 'removeVoiceServer' | 'patchVoiceConfig' | 'testVoiceServer'> {
  return {
    voiceStatus: () => call<VoiceStatus>('GET', 'voice/status'),
    async transcribe(audio) {
      const form = (deps.audioForm ?? webAudioForm)(audio)
      const response = await reach('voice/transcribe', { method: 'POST', body: form, ...(deps.headers === undefined ? {} : { headers: deps.headers() }) })
      if (response.ok) return read<VoiceResult>(response)
      const error = await failure(response, deps.onUnauthorized)
      throw response.status === 413 && error.code === 'unknown' ? new ApiFailure(413, 'file_too_large') : error
    },
    voiceConfig: () => call<VoiceConfigView>('GET', 'voice/config'),
    addVoiceServer: (input) => call<VoiceConfigView>('POST', 'voice/servers/add', input),
    removeVoiceServer: (id) => call<VoiceConfigView>('POST', 'voice/servers/remove', { id }),
    patchVoiceConfig: (patch) => call<VoiceConfigView>('POST', 'voice/config', patch),
    testVoiceServer: (id) => call<VoiceResult>('POST', 'voice/servers/test', { id }),
  }
}

export function createApiClient(deps: ApiDeps): ApiClient {
  const t = transport(deps)
  const { reach, send, call, post } = t

  return {
    boot: () => call<Boot>('GET', 'boot'),
    async messages(conversation, before, limit) {
      const query = new URLSearchParams({ conversation })
      if (before !== undefined) query.set('before', before)
      if (limit !== undefined) query.set('limit', String(limit))
      return (await call<{ messages: Message[] }>('GET', `messages?${query.toString()}`)).messages
    },
    async intent(request) {
      const response = await send('POST', 'intent', request)
      if (response.ok || response.status === 404) return read<IntentResult>(response)
      throw await failure(response, deps.onUnauthorized)
    },
    async upload(conversationId, file, caption, image) {
      const form = (deps.form ?? webForm)({ conversation: conversationId, file, caption, image })
      const response = await reach('files', { method: 'POST', body: form, ...(deps.headers === undefined ? {} : { headers: deps.headers() }) })
      if (response.ok || response.status === 404) return read<IntentResult>(response)
      if (response.status === 413) {
        const body = (await response.json().catch(() => ({}))) as { params?: Record<string, string | number> }
        return { ok: false, code: 'file_too_large', ...(body.params === undefined ? {} : { params: body.params }) }
      }
      throw await failure(response, deps.onUnauthorized)
    },
    prefs: () => call<Prefs>('GET', 'prefs'),
    setPrefs: (patch) => call<Prefs>('POST', 'prefs', patch),
    folders: () => call<FoldersState>('GET', 'folders'),
    createFolder: async (request) => (await call<{ folder: Folder }>('POST', 'folders/create', request)).folder,
    updateFolder: async (request) => (await call<{ folder: Folder }>('POST', 'folders/update', request)).folder,
    removeFolder: (id) => post('folders/remove', { id }),
    arrangeFolders: (request) => post('folders/arrange', request),
    async pastSessions(machine, cwd, limit, provider) {
      const query = new URLSearchParams({ machine, cwd })
      if (provider !== undefined) query.set('provider', provider)
      if (limit !== undefined) query.set('limit', String(limit))
      return (await call<{ sessions: PastSession[] }>('GET', `past-sessions?${query.toString()}`)).sessions
    },
    ...termMethods(call),
    devices: async () => (await call<{ devices: ListedDevice[] }>('GET', 'devices')).devices,
    pairLink: () => call<PairLink>('POST', 'devices/pair', {}),
    revokeDevice: (id) => post('devices/revoke', { id }),
    logout: () => post('logout'),
    logoutAll: () => post('logout-all'),
    registerPush: (token) => post('push/register', { token }),
    unregisterPush: () => post('push/unregister', {}),
    ...voiceMethods(deps, t),
    presence: (visible, clientId, idleSeconds) => post('presence', { visible, clientId, idleSeconds }),
  }
}
