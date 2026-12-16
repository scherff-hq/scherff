import { RpcError } from '@scherff/protocol'
import type { AgentToHub, CommandArgs, CommandName, CommandResult } from '@scherff/protocol'
import type { AdapterTerm, IntentResult, TermOpened, TerminalInput, Ulid } from '@scherff/sdk'
import type { EventBus } from '../bus/event-bus'
import type { SessionDirectory } from '../sessions/directory'
import type { Clock } from '../util/clock'
import { newUlid } from '../util/ulid'
import { liveSession, OK, refuse } from './common'
import type { Refusal } from './common'

export const TERM_IDLE_MS = 60_000

type TermMessage = Extract<AgentToHub, { type: 'termData' | 'termReset' | 'termEnd' }>

const KEYS: Record<string, string> = { Up: '\x1b[A', Down: '\x1b[B', Enter: '\r', Escape: '\x1b', Tab: '\t', BSpace: '\x7f' }

export interface TermStreamsOptions {
  bus: EventBus
  directory: SessionDirectory
  clock: Clock
  isOnline: (machineId: string) => boolean
  command: <N extends CommandName>(machineId: string, name: N, args: CommandArgs<N>) => Promise<CommandResult<N>>
  log: (scope: string) => (e: unknown) => void
  idleMs?: number
}

interface Stream {
  machineId: string
  timer: unknown
  readOnly: boolean
}

export function terminalData(input: TerminalInput): string {
  const run = input.run === undefined ? '' : `${input.run}\r`
  const keys = (input.keys ?? []).map((key) => KEYS[key] ?? '').join('')
  return `${run}${input.typed ?? ''}${keys}`
}

export class TermStreams implements AdapterTerm {
  private readonly streams = new Map<Ulid, Stream>()
  private readonly failure: (e: unknown) => void

  constructor(private readonly options: TermStreamsOptions) {
    this.failure = options.log('term')
  }

  get size(): number {
    return this.streams.size
  }

  async open(conversationId: Ulid): Promise<TermOpened | Refusal> {
    const { options } = this
    const found = options.directory.byConversation(conversationId)
    if (found === undefined) return refuse('action_stale')
    const capabilities = options.directory.providers.capabilitiesOf(found.machineId, found.provider)
    if (!capabilities.terminal && capabilities.activity !== true) return refuse('not_supported', { provider: found.provider })
    const s = liveSession(options.directory, conversationId)
    if (s === undefined) return refuse('session_ended')
    if (!options.isOnline(s.machineId)) return refuse('offline')
    const streamId = newUlid(options.clock.now())
    this.streams.set(streamId, { machineId: s.machineId, timer: this.arm(streamId), readOnly: false })
    try {
      const reply = await options.command(s.machineId, 'termOpen', { tag: s.tag, streamId })
      if ('noPane' in reply) return this.refused(streamId, 'terminal_no_pane')
      const stream = this.streams.get(streamId)
      if (stream === undefined) return refuse('terminal_failed')
      stream.readOnly = reply.readOnly === true
      return { streamId, ...reply }
    } catch (e) {
      return this.refused(streamId, this.codeOf(e))
    }
  }

  async input(streamId: Ulid, input: TerminalInput): Promise<IntentResult> {
    const stream = this.streams.get(streamId)
    if (stream === undefined) return refuse('action_stale')
    this.ping(streamId)
    const data = terminalData(input)
    if (data === '') return OK
    if (stream.readOnly) return refuse('not_supported')
    try {
      const reply = await this.options.command(stream.machineId, 'termInput', { streamId, data })
      return reply?.ok === true ? OK : refuse('terminal_failed')
    } catch (e) {
      return refuse(this.codeOf(e))
    }
  }

  ping(streamId: Ulid): boolean {
    const stream = this.streams.get(streamId)
    if (stream === undefined) return false
    this.options.clock.clearTimeout(stream.timer)
    stream.timer = this.arm(streamId)
    return true
  }

  async close(streamId: Ulid): Promise<void> {
    const stream = this.forget(streamId)
    if (stream === undefined) return
    try {
      await this.options.command(stream.machineId, 'termClose', { streamId })
    } catch (e) {
      this.failure(e)
    }
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.streams.keys()].map((id) => this.close(id)))
  }

  async machineGone(machineId: string): Promise<void> {
    for (const [id, stream] of [...this.streams]) {
      if (stream.machineId !== machineId) continue
      this.forget(id)
      await this.options.bus.publish({ type: 'term.end', streamId: id })
    }
  }

  async onAgent(machineId: string, msg: TermMessage): Promise<void> {
    if (this.streams.get(msg.streamId)?.machineId !== machineId) return
    const { bus } = this.options
    if (msg.type === 'termData') {
      await bus.publish({ type: 'term.data', streamId: msg.streamId, data: msg.data })
      return
    }
    if (msg.type === 'termReset') {
      const { cols, rows, cursorX, cursorY, snapshot } = msg
      await bus.publish({ type: 'term.reset', streamId: msg.streamId, view: { cols, rows, cursorX, cursorY, snapshot } })
      return
    }
    this.forget(msg.streamId)
    await bus.publish({ type: 'term.end', streamId: msg.streamId })
  }

  private async expire(streamId: Ulid): Promise<void> {
    if (!this.streams.has(streamId)) return
    await this.close(streamId)
    await this.options.bus.publish({ type: 'term.end', streamId })
  }

  private arm(streamId: Ulid): unknown {
    return this.options.clock.setTimeout(() => {
      this.expire(streamId).catch(this.failure)
    }, this.options.idleMs ?? TERM_IDLE_MS)
  }

  private forget(streamId: Ulid): Stream | undefined {
    const stream = this.streams.get(streamId)
    if (stream === undefined) return undefined
    this.streams.delete(streamId)
    this.options.clock.clearTimeout(stream.timer)
    return stream
  }

  private refused(streamId: Ulid, code: Refusal['code']): Refusal {
    this.forget(streamId)
    return refuse(code)
  }

  private codeOf(e: unknown): Refusal['code'] {
    if (e instanceof RpcError && e.kind === 'remote' && e.error?.code === 'unknown_command') return 'not_supported'
    if (e instanceof Error && e.message.endsWith('offline')) return 'offline'
    this.failure(e)
    return 'terminal_failed'
  }
}
