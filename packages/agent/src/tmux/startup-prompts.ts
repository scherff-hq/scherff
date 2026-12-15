import { resolve, sep } from 'node:path'
import type { Exec } from '../util/exec'

export type Dialog = { needle: string; keys: string[] } | { needle: string; choose: string }

export const CHANNEL_WARNING = 'I am using this for local development'
export const TRUST_PROMPT = 'Yes, I trust this folder'

export const DIALOGS: Dialog[] = [
  { needle: TRUST_PROMPT, choose: TRUST_PROMPT },
  { needle: 'Claude in Chrome extension detected', choose: 'Yes, use my browser' },
  { needle: 'Use this MCP server', keys: ['Up', 'Up', 'Enter'] },
  { needle: CHANNEL_WARNING, keys: ['Enter'] },
  { needle: 'Choose the text style', keys: ['Enter'] },
  { needle: 'This session belongs to another account', choose: 'Copy to' },
]

export const LOGIN_NEEDLES = ['Select login method']
export const NOT_LOGGED_IN = 'account is not logged in'

export const READY_NEEDLE = 'Channels (experimental)'
export const POLL_MS = 300

export function selectedLine(pane: string): string | undefined {
  return pane.split('\n').findLast((line) => line.trimStart().startsWith('❯'))
}

export function isTrustedDir(cwd: string, dirs: string[]): boolean {
  const target = resolve(cwd)
  return dirs.some((d) => {
    const root = resolve(d)
    return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
  })
}

export interface StartupPromptOptions {
  trust: boolean
  finished: () => boolean
  ask?: (signal: AbortSignal) => Promise<boolean | undefined>
}

const realSleep = (ms: number) => Bun.sleep(ms)

interface PromptState {
  answer: boolean | undefined
  asked: boolean
  pressed: boolean
}

async function answerTrust(
  key: (k: string) => Promise<unknown>,
  o: StartupPromptOptions,
  state: PromptState,
  asking: AbortController,
  selected: string | undefined,
): Promise<void> {
  if (o.trust || state.answer === true) {
    state.pressed = selected?.includes(TRUST_PROMPT) === true
    await key(state.pressed ? 'Enter' : 'Down')
  } else if (state.answer === false) {
    state.pressed = true
    await key('Escape')
  } else if (!state.asked && o.ask) {
    state.asked = true
    o.ask(asking.signal).then(
      (a) => {
        state.answer = a
      },
      () => undefined,
    )
  }
}

export async function confirmStartupPrompts(
  exec: Exec,
  pane: string,
  o: StartupPromptOptions,
  sleep: (ms: number) => Promise<void> = realSleep,
): Promise<boolean> {
  const asking = new AbortController()
  const state: PromptState = { answer: undefined, asked: false, pressed: false }
  const key = (k: string) => exec(['tmux', 'send-keys', '-t', pane, k])
  try {
    while (!o.finished()) {
      const r = await exec(['tmux', 'capture-pane', '-p', '-t', pane])
      if (r.code !== 0 || r.out.includes(READY_NEEDLE)) return false
      const selected = selectedLine(r.out)
      if (selected?.includes(CHANNEL_WARNING)) {
        await key('Enter')
        return true
      }
      if (r.out.includes(TRUST_PROMPT) && !state.pressed) await answerTrust(key, o, state, asking, selected)
      else if (state.asked && !state.pressed) asking.abort()
      await sleep(POLL_MS)
    }
    return false
  } finally {
    asking.abort()
  }
}
