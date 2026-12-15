import { appendFileSync, readFileSync } from 'node:fs'

interface RpcFailure {
  code: number
  message: string
  data?: unknown
}

interface NotifyStep {
  notify: { method: string; params?: unknown }
  delayMs?: number
}

interface RequestStep {
  request: { method: string; params?: unknown }
  delayMs?: number
}

interface RawStep {
  raw: string
  delayMs?: number
}

type Step = NotifyStep | RequestStep | RawStep

interface Reply {
  result?: unknown
  error?: RpcFailure
  delayMs?: number
  before?: Step[]
  after?: Step[]
  hang?: boolean
  cancelResult?: unknown
  silent?: boolean
  exit?: number
}

interface Script {
  logFile?: string
  startupDelayMs?: number
  stderr?: string[]
  stderrFlood?: number
  junkLines?: string[]
  crlf?: boolean
  splitChars?: number
  splitDelayMs?: number
  ignoreSigterm?: boolean
  exitAfterMessages?: number
  exitCode?: number
  closeStdoutOnExit?: boolean
  methods?: Record<string, Reply | Reply[]>
}

const script: Script = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as Script
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const eol = script.crlf === true ? '\r\n' : '\n'
const calls = new Map<string, number>()
const hung = new Map<string, Reply>()
const waiting = new Map<string, (response: unknown) => void>()
let sessionCounter = 0
let outId = 1000
let received = 0

const log = (entry: unknown) => {
  if (script.logFile !== undefined) appendFileSync(script.logFile, JSON.stringify(entry) + '\n')
}

const writeRaw = async (text: string) => {
  const size = script.splitChars
  if (size === undefined) {
    process.stdout.write(text)
    return
  }
  for (let i = 0; i < text.length; i += size) {
    process.stdout.write(text.slice(i, i + size))
    await sleep(script.splitDelayMs ?? 5)
  }
}

const send = async (message: unknown) => {
  await writeRaw(JSON.stringify(message) + eol)
}

const initializeResult = {
  protocolVersion: 1,
  authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }],
  agentInfo: { name: 'fake-acp', title: 'Fake ACP', version: '0.0.0' },
  agentCapabilities: {
    loadSession: true,
    promptCapabilities: { image: true, audio: false, embeddedContext: true },
    mcpCapabilities: { http: false, sse: false },
  },
}

const defaultResult = (method: string): unknown => {
  if (method === 'initialize') return initializeResult
  if (method === 'session/new') {
    sessionCounter += 1
    return {
      sessionId: `fake-session-${String(sessionCounter)}`,
      modes: {
        availableModes: [
          { id: 'default', name: 'Default' },
          { id: 'autoEdit', name: 'Auto Edit' },
          { id: 'yolo', name: 'YOLO' },
        ],
        currentModeId: 'default',
      },
      models: { availableModels: [{ modelId: 'auto', name: 'Auto' }], currentModelId: 'auto' },
    }
  }
  if (method === 'session/prompt') return { stopReason: 'end_turn' }
  return {}
}

const pick = (method: string): Reply => {
  const entry = script.methods?.[method]
  if (entry === undefined) return { result: defaultResult(method) }
  if (!Array.isArray(entry)) return entry
  const index = calls.get(method) ?? 0
  return entry[Math.min(index, entry.length - 1)] ?? {}
}

const runSteps = async (steps: Step[] | undefined) => {
  for (const step of steps ?? []) {
    if (step.delayMs !== undefined) await sleep(step.delayMs)
    if ('raw' in step) {
      await writeRaw(step.raw)
    } else if ('notify' in step) {
      await send({ jsonrpc: '2.0', method: step.notify.method, params: step.notify.params })
    } else {
      outId += 1
      const id = outId
      const answered = new Promise<unknown>((resolve) => {
        waiting.set(String(id), resolve)
      })
      await send({ jsonrpc: '2.0', id, method: step.request.method, params: step.request.params })
      await answered
    }
  }
}

const finish = async (id: unknown, reply: Reply) => {
  if (reply.silent !== true) {
    await send(reply.error === undefined ? { jsonrpc: '2.0', id, result: reply.result ?? {} } : { jsonrpc: '2.0', id, error: reply.error })
  }
  await runSteps(reply.after)
  if (reply.exit !== undefined) process.exit(reply.exit)
}

const handleRequest = async (id: unknown, method: string) => {
  const reply = pick(method)
  calls.set(method, (calls.get(method) ?? 0) + 1)
  await runSteps(reply.before)
  if (reply.delayMs !== undefined) await sleep(reply.delayMs)
  if (reply.hang === true) {
    hung.set(String(id), reply)
    return
  }
  await finish(id, reply)
}

const handleCancel = async () => {
  for (const [id, reply] of [...hung]) {
    hung.delete(id)
    await finish(Number(id), { result: reply.cancelResult ?? { stopReason: 'cancelled' } })
  }
}

const handleLine = async (line: string) => {
  const message = JSON.parse(line) as { id?: unknown; method?: string; params?: unknown; result?: unknown; error?: unknown }
  received += 1
  if (message.method === undefined) {
    log({ kind: 'response', id: message.id, result: message.result, error: message.error })
    waiting.get(String(message.id))?.(message.result ?? message.error)
    waiting.delete(String(message.id))
  } else if (message.id === undefined) {
    log({ kind: 'notification', method: message.method, params: message.params })
    if (message.method === 'session/cancel') await handleCancel()
  } else {
    log({ kind: 'request', id: message.id, method: message.method, params: message.params })
    void handleRequest(message.id, message.method)
  }
  if (script.exitAfterMessages !== undefined && received >= script.exitAfterMessages) process.exit(script.exitCode ?? 1)
}

if (script.ignoreSigterm === true) {
  process.on('SIGTERM', () => {
    log({ kind: 'sigterm' })
  })
}

const start = async () => {
  if (script.startupDelayMs !== undefined) await sleep(script.startupDelayMs)
  for (const line of script.stderr ?? []) process.stderr.write(line + '\n')
  for (let i = 0; i < (script.stderrFlood ?? 0); i += 1) process.stderr.write(`flood ${String(i)}\n`)
  for (const junk of script.junkLines ?? []) process.stdout.write(junk + '\n')
  log({ kind: 'started', pid: process.pid })
  let pending = ''
  const decoder = new TextDecoder()
  for await (const chunk of Bun.stdin.stream()) {
    pending += decoder.decode(chunk, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) if (line.trim() !== '') await handleLine(line)
  }
  if (script.ignoreSigterm === true) setInterval(() => undefined, 1000)
  else process.exit(0)
}

void start()
