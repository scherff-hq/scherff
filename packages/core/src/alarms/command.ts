import type { AlarmWhen } from '@scherff/protocol'
import { refuse } from '../input/common'
import type { Refusal } from '../input/common'
import { parseDuration, sugarToCron } from './schedule'

export type AlarmRef = { kind: 'number'; n: number } | { kind: 'id'; prefix: string }

export type AlarmCommand =
  | { kind: 'create'; when: AlarmWhen; prompt: string; title?: string; quiet: boolean; folder?: string; machineId?: string }
  | { kind: 'list' }
  | { kind: 'cancel' | 'pause' | 'resume'; ref: AlarmRef }

interface Token {
  value: string
  start: number
  quoted: boolean
}

const COMMAND = /^\/alarm(@\w+)?(\s|$)/i
const HEAD = /^\/alarm(@\w+)?/i
const CLOCK = /^\d{1,2}:\d{2}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\S+$/
const DURATION = /^\d+[mhd]$/
const EVERY_MINUTES = /^\d+m$/
const WALL_TIME = /^\d{1,2}:\d{2}(:\d{2})?$/
const NUMBER = /^\d+$/

export function isAlarmCommand(text: string): boolean {
  return COMMAND.test(text)
}

function badCommand(): Refusal {
  return refuse('alarm_bad_command')
}

function tokenize(text: string): Token[] | Refusal {
  const tokens: Token[] = []
  let i = 0
  while (i < text.length) {
    const ch = text.charAt(i)
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '"') {
      const close = text.indexOf('"', i + 1)
      if (close < 0) return badCommand()
      tokens.push({ value: text.slice(i + 1, close), start: i, quoted: true })
      i = close + 1
      continue
    }
    let end = i
    while (end < text.length && !/\s/.test(text.charAt(end))) end += 1
    tokens.push({ value: text.slice(i, end), start: i, quoted: false })
    i = end
  }
  return tokens
}

function isRefusal(value: unknown): value is Refusal {
  return typeof value === 'object' && value !== null && 'ok' in value
}

function ref(rest: Token[]): AlarmRef | Refusal {
  const [only, ...extra] = rest
  if (only === undefined || extra.length > 0 || only.value === '') return badCommand()
  if (!NUMBER.test(only.value)) return { kind: 'id', prefix: only.value }
  const n = Number(only.value)
  return n >= 1 ? { kind: 'number', n } : badCommand()
}

interface Parsed {
  schedule: { cron: string } | { in: string } | { at: string }
  used: number
}

function atTime(a: Token, b: Token | undefined): Parsed | Refusal {
  if (DATE_TIME.test(a.value)) return { schedule: { at: a.value }, used: 2 }
  if (!DATE.test(a.value) || b === undefined || !WALL_TIME.test(b.value)) return badCommand()
  return { schedule: { at: `${a.value} ${b.value}` }, used: 3 }
}

function sugar(phrase: string, used: number): Parsed | Refusal {
  const cron = sugarToCron(phrase)
  return typeof cron === 'string' ? { schedule: { cron }, used } : cron
}

function recurring(head: string, a: Token, b: Token | undefined): Parsed | Refusal {
  if (head === 'every') {
    return a.value.toLowerCase() === 'hour' || EVERY_MINUTES.test(a.value) ? sugar(`every ${a.value}`, 2) : badCommand()
  }
  if (head === 'daily' || head === 'weekdays') return CLOCK.test(a.value) ? sugar(`${head} ${a.value}`, 2) : badCommand()
  if (head === 'weekly') return b !== undefined && CLOCK.test(b.value) ? sugar(`weekly ${a.value} ${b.value}`, 3) : badCommand()
  return badCommand()
}

function schedule(tokens: Token[]): Parsed | Refusal {
  const head = tokens[0]?.value.toLowerCase()
  const a = tokens[1]
  if (head === undefined || a === undefined) return badCommand()
  if (head === 'in') return DURATION.test(a.value) && parseDuration(a.value) !== undefined ? { schedule: { in: a.value }, used: 2 } : badCommand()
  if (head === 'at') return atTime(a, tokens[2])
  if (head === 'cron') return a.quoted ? { schedule: { cron: a.value }, used: 2 } : badCommand()
  return recurring(head, a, tokens[2])
}

interface Flags {
  title?: string
  quiet: boolean
  folder?: string
  machineId?: string
  timezone?: string
  promptAt: number
}

function flags(tokens: Token[], from: number, text: string): Flags | Refusal {
  const out: Flags = { quiet: false, promptAt: text.length }
  const seen = new Set<string>()
  let i = from
  while (i < tokens.length) {
    const token = tokens[i]
    if (token === undefined) break
    if (token.quoted || !token.value.startsWith('--')) {
      out.promptAt = token.start
      return out
    }
    const name = token.value.toLowerCase()
    if (seen.has(name)) return badCommand()
    seen.add(name)
    if (name === '--quiet') {
      out.quiet = true
      i += 1
      continue
    }
    const next = tokens[i + 1]
    if (next === undefined || next.value === '' || (!next.quoted && next.value.startsWith('--'))) return badCommand()
    if (name === '--new') out.folder = next.value
    else if (name === '--machine') out.machineId = next.value
    else if (name === '--title') out.title = next.value
    else if (name === '--tz') out.timezone = next.value
    else return badCommand()
    i += 2
  }
  return out
}

function create(tokens: Token[], text: string): AlarmCommand | Refusal {
  const parsed = schedule(tokens)
  if (isRefusal(parsed)) return parsed
  const f = flags(tokens, parsed.used, text)
  if (isRefusal(f)) return f
  const prompt = text.slice(f.promptAt).trim()
  if (prompt === '') return badCommand()
  let when: AlarmWhen = parsed.schedule
  if (f.timezone !== undefined) {
    if ('in' in parsed.schedule) return badCommand()
    when = { ...parsed.schedule, timezone: f.timezone }
  }
  return {
    kind: 'create',
    when,
    prompt,
    quiet: f.quiet,
    ...(f.title === undefined ? {} : { title: f.title }),
    ...(f.folder === undefined ? {} : { folder: f.folder }),
    ...(f.machineId === undefined ? {} : { machineId: f.machineId }),
  }
}

export function parseAlarmCommand(text: string): AlarmCommand | Refusal {
  const head = HEAD.exec(text)
  if (head === null || !COMMAND.test(text)) return badCommand()
  const rest = text.slice(head[0].length).trim()
  const tokens = tokenize(rest)
  if (isRefusal(tokens)) return tokens
  const first = tokens[0]
  if (first === undefined) return badCommand()
  const word = first.value.toLowerCase()
  if (!first.quoted && word === 'list') return tokens.length === 1 ? { kind: 'list' } : badCommand()
  if (!first.quoted && (word === 'cancel' || word === 'pause' || word === 'resume')) {
    const r = ref(tokens.slice(1))
    return isRefusal(r) ? r : { kind: word, ref: r }
  }
  return create(tokens, rest)
}
