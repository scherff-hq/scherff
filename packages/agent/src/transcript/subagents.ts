import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { SubagentSnapshot } from '@scherff/protocol'
import { readUsageSample } from './context'
import { isObject, parseObject } from './json'
import { readTailText, tailLines } from './tail'

export interface SubagentLimits {
  maxListed: number
  tailBytes: number
}

type SubagentEntry = SubagentSnapshot['running'][number]

export interface DoneIds {
  toolUses: Set<string>
  launchedAt: Map<string, number>
  resumedAt: Map<string, number>
  endedAt: Map<string, number>
  settledAt: number
}

const META_SUFFIX = '.meta.json'
const TRANSCRIPT_SUFFIX = '.jsonl'

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

const NOTIFIED = /"(?:content|prompt)":"<task-notification>\\n<task-id>([^<]+)<\/task-id>/g
const HANDED_BACK = /<agent-message from=\\"([^"\\]+)\\">\\n\[Subagent hand-back\]/g
const RESUMED = /"resumedAgentId":"([^"]+)"/g
const TOOL_RESULT = /"tool_use_id":"([^"]+)"/g
const BLOB = '{"type":"api-request-blob"'
const TURN_END = '"subtype":"turn_duration"'
const PENDING = '"pendingBackgroundAgentCount":'

const emptyDone = (): DoneIds => ({ toolUses: new Set(), launchedAt: new Map(), resumedAt: new Map(), endedAt: new Map(), settledAt: -1 })

function mark(map: Map<string, number>, line: string, pattern: RegExp, at: number): void {
  for (const m of line.matchAll(pattern)) map.set(m[1] ?? '', at)
}

export function doneIds(transcriptPath: string): DoneIds {
  let raw: string
  try {
    raw = readFileSync(transcriptPath, 'utf8')
  } catch {
    return emptyDone()
  }
  const done = emptyDone()
  let pendingReported = false
  raw.split('\n').forEach((line, at) => {
    if (line.startsWith(BLOB)) return
    for (const m of line.matchAll(TOOL_RESULT)) {
      const id = m[1] ?? ''
      done.toolUses.add(id)
      if (!done.launchedAt.has(id)) done.launchedAt.set(id, at)
    }
    mark(done.resumedAt, line, RESUMED, at)
    mark(done.endedAt, line, NOTIFIED, at)
    mark(done.endedAt, line, HANDED_BACK, at)
    if (!line.includes(TURN_END)) return
    if (line.includes(PENDING)) pendingReported = true
    else if (pendingReported) done.settledAt = at
  })
  return done
}

export function subagentsDir(transcriptPath: string): string {
  return join(dirname(transcriptPath), basename(transcriptPath, TRANSCRIPT_SUFFIX), 'subagents')
}

function lastToolIn(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined
  const blocks = content as unknown[]
  for (let j = blocks.length - 1; j >= 0; j--) {
    const block = blocks[j]
    if (isObject(block) && block.type === 'tool_use') {
      const name = text(block.name)
      if (name) return name
    }
  }
  return undefined
}

export function lastToolName(tail: string, truncated: boolean): string | undefined {
  const lines = tailLines({ text: tail, truncated })
  for (let i = lines.length - 1; i >= 0; i--) {
    const obj = parseObject(lines[i] ?? '')
    const name = obj && isObject(obj.message) ? lastToolIn(obj.message.content) : undefined
    if (name) return name
  }
  return undefined
}

function lastToolOfFile(path: string, bytes: number): string | undefined {
  const fd = openSync(path, 'r')
  try {
    const tail = readTailText(fd, fstatSync(fd).size, bytes)
    return lastToolName(tail.text, tail.truncated)
  } finally {
    closeSync(fd)
  }
}

function backgroundFinished(agentId: string, toolUseId: string | undefined, done: DoneIds): boolean {
  const launched = toolUseId === undefined ? undefined : done.launchedAt.get(toolUseId)
  const started = Math.max(launched ?? -1, done.resumedAt.get(agentId) ?? -1)
  if ((done.endedAt.get(agentId) ?? -1) > started) return true
  return started >= 0 && done.settledAt > started
}

function isFinished(meta: Record<string, unknown>, agentId: string, done: DoneIds): boolean {
  if (meta.finished === true) return true
  const toolUseId = text(meta.toolUseId)
  if (meta.requestShape === 'background') return backgroundFinished(agentId, toolUseId, done)
  return toolUseId !== undefined && done.toolUses.has(toolUseId)
}

function readEntry(dir: string, metaFile: string, limits: SubagentLimits, done: DoneIds): { entry: SubagentEntry; finished: boolean } | undefined {
  let meta: Record<string, unknown> | undefined
  try {
    meta = parseObject(readFileSync(join(dir, metaFile), 'utf8'))
  } catch {
    return undefined
  }
  if (!meta) return undefined
  const base = metaFile.slice(0, -META_SUFFIX.length)
  const transcript = join(dir, base + TRANSCRIPT_SUFFIX)
  const finished = isFinished(meta, base.replace(/^agent-/, ''), done)
  let stat: { birthtimeMs: number; mtimeMs: number }
  try {
    stat = statSync(existsSync(transcript) ? transcript : join(dir, metaFile))
  } catch {
    return undefined
  }
  const entry: SubagentEntry = {
    description: text(meta.description) ?? text(meta.agentType) ?? base,
    startedAt: stat.birthtimeMs,
    lastActivityAt: stat.mtimeMs,
  }
  const model = text(meta.model) ?? text(meta.pickedEffortModel)
  if (model) entry.model = model
  const agentType = text(meta.agentType)
  if (agentType) entry.agentType = agentType
  if (!finished) {
    try {
      const tool = lastToolOfFile(transcript, limits.tailBytes)
      if (tool) entry.tool = tool
    } catch {
      return { entry, finished }
    }
  }
  return { entry, finished }
}

function metaFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(META_SUFFIX))
  } catch {
    return []
  }
}

export function readSubagents(transcriptPath: string, limits: SubagentLimits, now: number): SubagentSnapshot {
  const dir = subagentsDir(transcriptPath)
  const done = doneIds(transcriptPath)
  const running: SubagentEntry[] = []
  const finished: SubagentEntry[] = []
  for (const file of metaFiles(dir)) {
    const read = readEntry(dir, file, limits, done)
    if (read) (read.finished ? finished : running).push(read.entry)
  }
  running.sort((a, b) => a.startedAt - b.startedAt)
  finished.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
  return {
    now,
    runningCount: running.length,
    finishedCount: finished.length,
    running: running.slice(0, limits.maxListed),
    finished: finished.slice(0, limits.maxListed),
  }
}

export interface SubagentContext {
  id: string
  description: string
  used: number | undefined
  finished: boolean
}

export function readSubagentContexts(transcriptPath: string, tailBytes: number): SubagentContext[] {
  const dir = subagentsDir(transcriptPath)
  const done = doneIds(transcriptPath)
  const out: SubagentContext[] = []
  for (const file of metaFiles(dir)) {
    let meta: Record<string, unknown> | undefined
    try {
      meta = parseObject(readFileSync(join(dir, file), 'utf8'))
    } catch {
      continue
    }
    if (!meta) continue
    const base = file.slice(0, -META_SUFFIX.length)
    const id = base.replace(/^agent-/, '')
    const finished = isFinished(meta, id, done)
    const used = finished ? undefined : readUsageSample(join(dir, base + TRANSCRIPT_SUFFIX), tailBytes, true, true)?.used
    out.push({ id, description: text(meta.description) ?? text(meta.agentType) ?? base, used, finished })
  }
  return out
}
