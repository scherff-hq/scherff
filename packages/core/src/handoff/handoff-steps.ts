import { MAX_BATCH_BYTES, MAX_TRANSCRIPT_LINES, PROTOCOL_VERSION, byteSize, chunkItems, wipNeeded } from '@scherff/protocol'
import type { CommandArgs, GitTarget, HandoffReceipt, HandoffState, MachineFavorite } from '@scherff/protocol'
import { HANDOFF_STEP_KEYS } from '@scherff/sdk'
import type { Block, HandoffMode, NoticeCode, NoticeParams, Ulid } from '@scherff/sdk'
import type { Records } from '../bus/records'
import { noticeBlock } from '../control/chat'
import type { ControlDeps } from '../control/common'
import type { GoneWaiters } from '../control/gone'
import { failureOf } from '../input/common'
import type { Flushed } from '../transcripts/transcript-sync'
import type { TranscriptStore } from '../transcripts/transcript-store'
import { newUlid } from '../util/ulid'
import type { Machine } from '../wire/machine-registry'
import type { HandoffFavorites } from './handoff-favorites'

export type HandoffStep = (typeof HANDOFF_STEP_KEYS)[number]

export interface HandoffTranscripts {
  store: Pick<TranscriptStore, 'readAsync'>
  flushTranscript(machineId: string, sessionId: string): Promise<Flushed>
}

export interface HandoffDeps extends ControlDeps {
  transcripts: HandoffTranscripts
  gone: GoneWaiters
  favorites: HandoffFavorites
}

export interface HandoffRun {
  conversationId: Ulid
  provider: string
  sessionId: string
  machineId: string
  cwd: string
  target: Machine
  sourceFavorite: MachineFavorite
  targetFavorite: MachineFavorite
  branch: string | undefined
  name?: string
  wipRef?: string
  stopped: boolean
}

export class StepError extends Error {
  constructor(
    readonly step: HandoffStep,
    readonly code: NoticeCode,
    readonly params?: NoticeParams,
  ) {
    super(code)
  }
}

export function stepError(deps: HandoffDeps, step: HandoffStep, e: unknown): StepError {
  if (e instanceof StepError) return e
  const refusal = failureOf(e, deps.log('handoff'))
  return new StepError(step, refusal.code, refusal.params)
}

export function failureBlocks(error: StepError, tail: NoticeCode): Block[] {
  return [noticeBlock('handoff_failed'), noticeBlock(`step_${error.step}`), noticeBlock(error.code, error.params), noticeBlock(tail)]
}

export class Progress {
  private readonly blocks: Block[] = []
  private id: Ulid | undefined

  constructor(
    private readonly records: Records,
    private readonly conversationId: Ulid,
    private readonly failure: (e: unknown) => void,
  ) {}

  async add(code: NoticeCode, params?: NoticeParams): Promise<void> {
    this.blocks.push(noticeBlock(code, params))
    await this.write()
  }

  async fail(error: StepError, tail: NoticeCode): Promise<void> {
    this.blocks.push(...failureBlocks(error, tail))
    await this.write()
  }

  private async write(): Promise<void> {
    try {
      if (this.id === undefined) {
        const message = await this.records.createMessage({ conversationId: this.conversationId, author: { kind: 'system' }, blocks: [...this.blocks] })
        this.id = message.id
      } else await this.records.updateMessage(this.id, { blocks: [...this.blocks] })
    } catch (e) {
      this.failure(e)
    }
  }
}

export async function machineName(deps: ControlDeps, machineId: string): Promise<string> {
  return (await deps.machines()).find((m) => m.id === machineId)?.name ?? machineId
}

export async function flush(deps: HandoffDeps, machineId: string, sessionId: string): Promise<void> {
  let done: Flushed
  try {
    done = await deps.transcripts.flushTranscript(machineId, sessionId)
  } catch (e) {
    deps.log('handoff')(e)
    throw new StepError('flush', 'handoff_flushFailed')
  }
  if (!done.complete) throw new StepError('flush', 'handoff_flushFailed')
}

export async function prepare(deps: HandoffDeps, machineId: string, sessionId: string, wip?: { untracked: boolean }): Promise<HandoffState> {
  const args: CommandArgs<'handoffPrepare'> = wip === undefined ? { sessionId } : { sessionId, wip: true, ...(wip.untracked ? { untracked: true } : {}) }
  try {
    return await deps.links.command(machineId, 'handoffPrepare', args)
  } catch (e) {
    throw stepError(deps, wip === undefined ? 'prepare' : 'wip', e)
  }
}

export async function receive(deps: HandoffDeps, machineId: string, args: CommandArgs<'handoffReceive'>, step: HandoffStep): Promise<HandoffReceipt> {
  try {
    return await deps.links.command(machineId, 'handoffReceive', args)
  } catch (e) {
    throw stepError(deps, step, e)
  }
}

export async function readCopy(deps: HandoffDeps, machineId: string, sessionId: string): Promise<string[] | undefined> {
  const text = await deps.transcripts.store.readAsync(machineId, sessionId)
  return text?.split('\n').filter((line) => line.length > 0)
}

export async function transfer(deps: HandoffDeps, machineId: string, base: { sessionId: string; targetPath: string }, lines: string[]): Promise<string> {
  const transferId = newUlid(deps.clock.now())
  const envelope =
    byteSize({ v: PROTOCOL_VERSION, type: 'command', requestId: transferId, name: 'handoffReceive', args: { ...base, git: {}, transferId, lines: [] } }) + 256
  const chunks = lines.length > 0 ? chunkItems(lines, MAX_TRANSCRIPT_LINES, MAX_BATCH_BYTES, envelope) : [[]]
  for (const chunk of chunks) await receive(deps, machineId, { ...base, git: {}, transferId, lines: chunk }, 'transfer')
  return transferId
}

export function needsChoice(state: HandoffState): boolean {
  return state.repo && (!state.clean || !state.pushed)
}

export function plan(mode: HandoffMode, state: HandoffState): GitTarget {
  if (!state.repo) return {}
  const remote = state.remoteUrl === undefined ? {} : { remoteUrl: state.remoteUrl }
  if ((mode === 'wip' || mode === 'wipUntracked') && wipNeeded(state, mode === 'wipUntracked')) return { wip: true, ...remote }
  if (mode === 'plain' && needsChoice(state)) {
    if (state.branch !== undefined) return { branch: state.branch, ...remote }
    return state.head === undefined ? {} : { sha: state.head, ...remote }
  }
  if (state.head === undefined) return {}
  return state.branch === undefined ? { sha: state.head, ...remote } : { branch: state.branch, sha: state.head, ...remote }
}

const SHORT_SHA = 7

function gitBlocks(git: GitTarget, receipt: HandoffReceipt, wipRef: string | undefined): Block[] {
  const r = receipt.git
  if (r === undefined) return [noticeBlock('handoff_noGit')]
  if (git.wip === true && wipRef !== undefined) return [noticeBlock('handoff_wipLine', { ref: wipRef })]
  const sha = r.sha.slice(0, SHORT_SHA)
  if (r.branch !== undefined && !r.detached) return [noticeBlock('handoff_branchLine', { branch: r.branch, sha })]
  if (r.branch !== undefined) return [noticeBlock('handoff_diverged', { branch: r.branch }), noticeBlock('handoff_detachedLine', { sha })]
  return [noticeBlock('handoff_detachedLine', { sha })]
}

export function receiptBlocks(targetName: string, git: GitTarget, receipt: HandoffReceipt, wipRef: string | undefined): Block[] {
  const blocks = [noticeBlock('handoff_continuing', { name: targetName }), ...gitBlocks(git, receipt, wipRef)]
  if (receipt.dropped !== undefined && receipt.dropped > 0) blocks.push(noticeBlock('handoff_dropped', { count: receipt.dropped }))
  if (receipt.backup !== undefined) blocks.push(noticeBlock('handoff_backup'))
  return blocks
}
