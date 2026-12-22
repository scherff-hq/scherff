import type { AgentError, HookEvent, MirrorEvent, PermissionRequest, Recap, SessionEvent, SessionInfo } from '@scherff/protocol'
import { isSubagentEvent, PROMPT_TOO_LONG } from '@scherff/protocol'
import type { Links } from '../links/links'
import { hubKey } from '../sessions/directory'
import { chainTitle } from '../sessions/titles'
import type { HubSession } from '../sessions/directory'
import type { BackState, PresenceSink } from '../sessions/presence'
import { markAnswered } from './answered'
import { loud, post } from './context'
import type { FlowDeps } from './context'
import { Done } from './done'
import { Mirror } from './mirror'
import { offlineNotice } from './offline'
import { postSessionEnd, postStopReason } from './outcomes'
import { RecapPoster } from './recap'
import { createSerial } from './serial'
import type { Serial } from './serial'

export type HookInput = Extract<SessionEvent['event'], { kind: 'hook' }>

export interface FlowExtension {
  onHook?(s: HubSession, hook: HookEvent): Promise<Record<string, unknown> | undefined>
  afterDone?(s: HubSession): Promise<void>
  onTooLong?(s: HubSession): Promise<void>
  onPermission?(s: HubSession, request: PermissionRequest): Promise<void>
  onMachineBack?(s: HubSession, state: BackState): Promise<void>
  onMachineOffline?(s: HubSession): Promise<void>
  onEnded?(s: HubSession): Promise<void>
  onRolledOver?(s: HubSession, successorId: string): Promise<void>
  onRolloverFailed?(s: HubSession): Promise<void>
  onStale?(s: HubSession): Promise<void>
  onConnected?(s: HubSession): Promise<void>
}

export interface SessionFlowOptions extends FlowDeps {
  log: (scope: string) => (e: unknown) => void
  hookReply: Links['hookReply']
}

function hitUsageLimit(hook: HookEvent, reported: SessionInfo['status'] | undefined): boolean {
  return hook.hook_event_name === 'StopFailure' && hook.error === 'rate_limit' && reported !== 'idle'
}

function filledContext(hook: HookEvent): boolean {
  const said = hook.last_assistant_message
  return hook.error === 'invalid_request' && typeof said === 'string' && said.startsWith(PROMPT_TOO_LONG)
}

export class SessionFlow implements PresenceSink {
  readonly serial: Serial
  private readonly extensions: FlowExtension[] = []
  private readonly failure: (e: unknown) => void
  private readonly done: Done
  private readonly mirror: Mirror
  private readonly recap: RecapPoster

  constructor(private readonly options: SessionFlowOptions) {
    this.failure = options.log('flow')
    this.serial = createSerial(this.failure)
    this.done = new Done(options)
    this.mirror = new Mirror(options, this.done, { tooLong: (s) => this.each((x) => x.onTooLong?.(s)) })
    this.recap = new RecapPoster(options)
  }

  extend(extension: FlowExtension): void {
    this.extensions.push(extension)
  }

  settled(): Promise<void> {
    return this.serial.settled()
  }

  attach(links: Links): () => void {
    const stops = [
      links.onMessage('sessionEvent', (machineId, msg) => {
        this.dispatch(links, machineId, msg.event).catch(this.failure)
      }),
      links.onMessage('mirror', (machineId, msg) => {
        this.onMirror(machineId, msg.tag, msg.events).catch(this.failure)
      }),
      links.onMessage('rolloverFailed', (machineId, msg) => {
        this.onRolloverFailed(machineId, msg.tag, msg.toProvider, msg.error).catch(this.failure)
      }),
      links.onMessage('rollover', (machineId, msg) => {
        this.onRollover(machineId, msg.tag, msg.toTitle, msg.toTag, msg.toProvider, msg.keep).catch(this.failure)
      }),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }

  async onBridge(s: HubSession): Promise<void> {
    if (s.connected && s.status !== 'ended') {
      await this.each((x) => x.onConnected?.(s))
      return
    }
    this.mirror.forget(s.key)
    await this.each((x) => x.onEnded?.(s))
    if (s.conversationId !== undefined && !this.options.directory.providers.capabilitiesOf(s.machineId, s.provider).terminal)
      await this.options.records.closeConversation(s.conversationId)
  }

  async onHook(machineId: string, input: HookInput): Promise<Record<string, unknown>> {
    try {
      return (await this.handleHook(machineId, input)) ?? {}
    } catch (e) {
      this.failure(e)
      return {}
    }
  }

  async onMirror(machineId: string, tag: string, events: MirrorEvent[]): Promise<void> {
    const s = this.live(machineId, tag)
    if (s === undefined) return
    await this.serial(s.key, () => this.mirror.run(s, events))
  }

  async onRollover(machineId: string, tag: string, toTitle: string, toTag?: string, toProvider?: string, keep?: boolean): Promise<void> {
    const s = this.live(machineId, tag)
    if (s === undefined || !this.options.directory.providers.capabilitiesOf(s.machineId, s.provider).rollover) return
    await this.serial(s.key, async () => {
      const linked =
        s.conversationId === undefined || toTag === undefined ? undefined : await this.linkSuccessor(s.conversationId, machineId, toTag, toProvider)
      const title = linked?.title ?? toTitle
      await post(this.options, s, { author: { kind: 'system' }, blocks: [{ type: 'notice', code: 'rolled_over', params: { title } }] })
      if (linked !== undefined && keep !== true) await this.each((x) => x.onRolledOver?.(s, linked.id))
      if (s.conversationId !== undefined && keep !== true) await this.options.records.closeConversation(s.conversationId)
    })
  }

  async onRolloverFailed(machineId: string, tag: string, toProvider: string, error: AgentError): Promise<void> {
    const s = this.live(machineId, tag)
    if (s === undefined) return
    const label = this.options.directory.providers.providersOf(machineId).find((p) => p.id === toProvider)?.label ?? toProvider
    await this.serial(s.key, async () => {
      if (error.code === 'close_failed') {
        if (s.conversationId !== undefined) await this.options.records.reopenConversation(s.conversationId)
        await post(this.options, s, {
          author: { kind: 'system' },
          blocks: [{ type: 'notice', code: error.code }],
          notify: await loud(this.options),
        })
        return
      }
      await this.each((x) => x.onRolloverFailed?.(s))
      await post(this.options, s, {
        author: { kind: 'system' },
        blocks: [
          { type: 'notice', code: 'continue_failed', params: { provider: label } },
          { type: 'notice', code: error.code, ...(error.params === undefined ? {} : { params: error.params }) },
        ],
        notify: await loud(this.options),
      })
    })
  }

  private async linkSuccessor(
    predecessorId: string,
    machineId: string,
    toTag: string,
    toProvider?: string,
  ): Promise<{ id: string; title: string } | undefined> {
    const { store, records } = this.options
    await this.options.directory.settled()
    const predecessor = await store.conversations.get(predecessorId)
    if (predecessor === undefined) return undefined
    const fields = { title: chainTitle(await store.conversations.list(), predecessor), titleSource: 'name' as const, rolledFrom: predecessor.id }
    const existing = await store.conversations.findByTag(machineId, toTag)
    if (existing !== undefined) {
      await records.updateConversation(existing.id, fields)
      return { id: existing.id, title: fields.title }
    }
    const created = await records.openConversation({
      kind: 'session',
      ...fields,
      machineId,
      ...(predecessor.cwd === undefined ? {} : { cwd: predecessor.cwd }),
      ...(toProvider === undefined ? (predecessor.provider === undefined ? {} : { provider: predecessor.provider }) : { provider: toProvider }),
    })
    await store.conversations.bindTag(machineId, toTag, created.id)
    return { id: created.id, title: fields.title }
  }

  async onMachineGone(s: HubSession, stillGone: () => boolean): Promise<void> {
    await this.each((x) => x.onMachineOffline?.(s))
    if (!stillGone()) return
    await this.each((x) => x.onEnded?.(s))
    if (!stillGone()) return
    await offlineNotice(this.options, s)
  }

  async onMachineBack(s: HubSession, state: BackState): Promise<void> {
    await this.each((x) => x.onMachineBack?.(s, state))
  }

  async onPermission(s: HubSession, request: PermissionRequest): Promise<void> {
    await this.each((x) => x.onPermission?.(s, request))
  }

  private async dispatch(links: Links, machineId: string, event: SessionEvent['event']): Promise<void> {
    if (event.kind === 'hook') {
      const response = await this.onHook(machineId, event)
      if (event.hookId !== undefined) links.hookReply(machineId, event.hookId, response)
      return
    }
    if (event.kind === 'bridge') {
      const s = await this.options.directory.upsert(machineId, event.session)
      if (this.options.directory.isStale(s)) await this.each((x) => x.onStale?.(s))
      else await this.onBridge(s)
      return
    }
    await this.options.directory.settled()
    const s = this.live(machineId, event.tag)
    if (s?.connected === true) await this.onPermission(s, event.request)
  }

  private async handleHook(machineId: string, input: HookInput): Promise<Record<string, unknown> | undefined> {
    const { directory } = this.options
    const { hook, session, recap } = input
    if (session !== undefined) await directory.upsert(machineId, session)
    const s = directory.get(hubKey(machineId, hook.tag))
    if (s === undefined) return undefined
    if (directory.isStale(s)) {
      await this.each((x) => x.onStale?.(s))
      return undefined
    }
    if (hook.hook_event_name === 'UserPromptSubmit' && !isSubagentEvent(hook)) void this.serial(s.key, () => markAnswered(this.options, s))
    for (const extension of this.extensions) {
      const reply = await extension.onHook?.(s, hook)
      if (reply !== undefined) return reply
    }
    if (isSubagentEvent(hook)) return undefined
    this.queueRecap(s, hook, recap)
    if (hook.hook_event_name === 'SessionEnd') void this.serial(s.key, () => postSessionEnd(this.options, s, hook))
    if (hook.hook_event_name === 'Stop') this.queueDone(s, hook)
    if (hook.hook_event_name === 'StopFailure') this.queueFailed(s, hook, session?.status)
    return undefined
  }

  private queueRecap(s: HubSession, hook: HookEvent, recap: Recap | undefined): void {
    const taken = this.recap.take(s, hook, recap)
    if (taken === undefined) return
    void this.serial(s.key, () => this.recap.post(s, taken))
  }

  private queueDone(s: HubSession, hook: HookEvent): void {
    void this.serial(s.key, async () => {
      this.mirror.rotate(s.key)
      try {
        await postStopReason(this.options, s, hook)
        await this.done.post(s)
      } finally {
        await this.each((x) => x.afterDone?.(s))
      }
    })
  }

  private queueFailed(s: HubSession, hook: HookEvent, reported: SessionInfo['status'] | undefined): void {
    void this.serial(s.key, async () => {
      this.mirror.rotate(s.key)
      if (hitUsageLimit(hook, reported) || filledContext(hook)) return
      await this.each((x) => x.afterDone?.(s))
    })
  }

  private live(machineId: string, tag: string): HubSession | undefined {
    const s = this.options.directory.get(hubKey(machineId, tag))
    return s === undefined || this.options.directory.isStale(s) ? undefined : s
  }

  private async each(fn: (extension: FlowExtension) => Promise<void> | undefined): Promise<void> {
    for (const extension of this.extensions) {
      try {
        await fn(extension)
      } catch (e) {
        this.failure(e)
      }
    }
  }
}

export function createSessionFlow(options: SessionFlowOptions): SessionFlow {
  return new SessionFlow(options)
}
