import { closeSync, fstatSync, openSync } from 'node:fs'
import { modelIdSchema } from '@scherff/protocol'
import { isObject, parseObject } from './json'
import { readTailText } from './tail'

export interface UsageSample {
  used: number
  model?: string
  effort?: string
}

export interface ContextUsage extends UsageSample {
  limit: number
}

export interface ContextUsageOptions {
  limitOverride?: number
  tailBytes?: number
  grow?: boolean
}

const TAIL_BYTES = 256 * 1024
const TAIL_GROWTH = 4
const DEFAULT_LIMIT = 200_000
const LONG_LIMIT = 1_000_000
const LONG_MODEL = /\[1m\]|claude-(opus|sonnet|haiku|fable)-5|^(opus|sonnet|fable)$/i

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

export function parseUsageLine(line: string, sidechain = false): UsageSample | undefined {
  const obj = parseObject(line)
  if (!obj || (obj.isSidechain === true && !sidechain) || obj.type !== 'assistant' || !isObject(obj.message)) return undefined
  const usage = obj.message.usage
  if (!isObject(usage)) return undefined
  const sample: UsageSample = {
    used: count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens),
  }
  if (typeof obj.message.model === 'string') sample.model = obj.message.model
  if (typeof obj.effort === 'string') sample.effort = obj.effort
  return sample
}

export function lastUsage(text: string, sidechain = false): UsageSample | undefined {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? ''
    if (!line.includes('"usage"')) continue
    const found = parseUsageLine(line, sidechain)
    if (found) return found
  }
  return undefined
}

export function contextLimit(model: string | undefined, override?: number, used = 0): number {
  if (override !== undefined) return override
  const limit = model !== undefined && LONG_MODEL.test(model) ? LONG_LIMIT : DEFAULT_LIMIT
  return used > limit ? LONG_LIMIT : limit
}

function searchTail<T>(path: string, tailBytes: number, grow: boolean, find: (text: string) => T | undefined): T | undefined {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return undefined
  }
  try {
    const size = fstatSync(fd).size
    let span = Math.min(size, tailBytes)
    for (;;) {
      const tail = readTailText(fd, size, span)
      const text = tail.truncated ? tail.text.slice(tail.text.indexOf('\n') + 1) : tail.text
      const found = find(text)
      if (found !== undefined || !tail.truncated || !grow) return found
      span = Math.min(size, span * TAIL_GROWTH)
    }
  } catch {
    return undefined
  } finally {
    closeSync(fd)
  }
}

export function readUsageSample(path: string, tailBytes = TAIL_BYTES, grow = true, sidechain = false): UsageSample | undefined {
  return searchTail(path, tailBytes, grow, (text) => lastUsage(text, sidechain))
}

export function lastModel(lines: readonly string[]): string | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? ''
    if (!line.includes('"model"')) continue
    const obj = parseObject(line)
    if (!obj || obj.isSidechain === true || obj.type !== 'assistant' || !isObject(obj.message)) continue
    const model = modelIdSchema.safeParse(obj.message.model)
    if (model.success) return model.data
  }
  return undefined
}

export function readLastModel(path: string): string | undefined {
  return searchTail(path, TAIL_BYTES, true, (text) => lastModel(text.split('\n')))
}

export function contextUsage(path: string, options: ContextUsageOptions = {}): ContextUsage | undefined {
  const sample = readUsageSample(path, options.tailBytes, options.grow)
  if (!sample) return undefined
  return { ...sample, limit: contextLimit(sample.model, options.limitOverride, sample.used) }
}
