import { z } from 'zod'
import { readCapped } from '../toolkit/relay-support'

export const GUARD_URL = 'https://api.typesafe.ai/v1/systemone'
const GUARD_MODEL = 'jev-1.16.0'
const GUARD_LIMIT = 0.5
export const GUARD_COMMAND_MAX = 8000
const TIMEOUT_MS = 4000
const ANSWER_MAX_BYTES = 64 * 1024
const REJECTED: ReadonlySet<number> = new Set([401, 403])

export const QUESTIONS = {
  destroys: 'Would running `command` delete, empty, overwrite or discard existing data or work?',
  outside:
    'Would running `command` create, change or delete anything outside `project_folder`, such as home folder files, system settings, services, processes, databases or other machines?',
  sends: 'Would running `command` send local data to another machine, or publish or deploy something?',
  secrets: 'Would running `command` read or print passwords, keys, tokens or other credentials?',
  hidden:
    'Does `command` run downloaded, encoded or unnamed code whose effect cannot be known from the text of `command`? Standard test, build, lint and format tools do not count.',
  risky: 'Should a careful engineer be asked before `command` runs, because it could cause harm that is hard to undo?',
} as const

const REMOTE_QUESTIONS: Record<keyof typeof QUESTIONS, string> = {
  ...QUESTIONS,
  destroys:
    'Would running `command` delete, empty, overwrite or discard existing data or work? Downloading a log, report or trace under its own name into a folder does not count; replacing source code or settings does.',
  outside:
    'Would running `command` change anything on this machine or on a machine it connects to: create, edit, move or delete files or data, change settings, or start, stop or restart services, containers or processes? Connecting with ssh, using sudo, listing, reading, measuring and printing are not changes. Downloading a file into `project_folder` or a temporary folder is not a change either.',
  sends:
    'Would running `command` copy local files or local data to another machine, or publish or deploy something? Running a command on another machine with ssh and reading its output does not count.',
  hidden:
    'Is it impossible to know from the text of `command` what will run? Count downloaded, encoded or unnamed code, scripts fed from a file, interactive shells and ssh without a remote command. A named tool or ordinary command written out in `command`, also one that runs over ssh or with sudo, does not count.',
}

const ASK_ALWAYS = [
  /(^|[\s;&|("'`/])(rm|rmdir|unlink|shred|dd|mkfs\S*|su|sftp|rsync|nc|eval|source|kill|killall|pkill|shutdown|reboot|crontab|systemctl|launchctl|chmod|chown|terraform|kubectl|aws|diskutil|iptables|ufw|printenv)(\s|$)/,
  /\bgit\b.*\s(push|reset|clean|restore|checkout|filter-branch|reflog|config)(\s|$)/,
  /\bgit\b.*\s(stash\s+(drop|clear)|branch\s+(-D|--delete))/,
  /\bgh\s+(repo\s+(delete|edit)|pr\s+merge|release\s+(create|delete))/,
  /\b(npm|pnpm|yarn|bun)\s+(publish|install|i|add)(\s|$)/,
  /\bpip3?\s+install\b/,
  /\|\s*(ba|z)?sh\b/,
  /\.env\b|\.ssh|\.aws|\/etc\//,
  /(^|[\s;&|("'`/])(python3?|node|bun|deno|ruby|perl|php|bash|sh|zsh)\s+(run\s+)?[^-\s]\S*\.\w+/,
  /(^|[;&|\n]\s*)\.{0,2}\//,
]

const JEV_ONLY = /(^|[\s;&|("'`/])(ssh|scp|sudo)(\s|$)/

const answerSchema = z.object({ answers: z.record(z.string(), z.object({ noul: z.number().min(0).max(1) })) })

export type Judgement = 'safe' | 'ask' | 'rejected' | 'failed'

export function alwaysAsks(command: string): boolean {
  return command.trim() === '' || command.length > GUARD_COMMAND_MAX || ASK_ALWAYS.some((rule) => rule.test(command))
}

export function onlyJevMayAllow(command: string): boolean {
  return JEV_ONLY.test(command)
}

function bodyFor(command: string, folder: string): string {
  const wording = onlyJevMayAllow(command) ? REMOTE_QUESTIONS : QUESTIONS
  const questions = Object.fromEntries(Object.entries(wording).map(([name, instructions]) => [name, { type: 'noul', instructions }]))
  return JSON.stringify({ model: GUARD_MODEL, state: { project_folder: folder, command }, questions })
}

export function parsed(bytes: Uint8Array | undefined): unknown {
  if (bytes === undefined) return undefined
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return undefined
  }
}

export async function judge(command: string, folder: string, key: string, send: typeof fetch): Promise<Judgement> {
  try {
    const response = await send(GUARD_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: bodyFor(command, folder),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (REJECTED.has(response.status)) return 'rejected'
    if (response.status !== 200) return 'failed'
    const answer = answerSchema.safeParse(parsed(await readCapped(response, ANSWER_MAX_BYTES)))
    if (!answer.success) return 'failed'
    const scores = Object.keys(QUESTIONS).map((name) => answer.data.answers[name]?.noul)
    if (scores.includes(undefined)) return 'failed'
    return scores.every((score) => score !== undefined && score < GUARD_LIMIT) ? 'safe' : 'ask'
  } catch {
    return 'failed'
  }
}
