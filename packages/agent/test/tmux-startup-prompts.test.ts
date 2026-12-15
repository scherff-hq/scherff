import { describe, expect, test } from 'bun:test'
import { READY_NEEDLE, confirmStartupPrompts, isTrustedDir } from '../src/index'
import { execOf, instant } from './support/exec'

const NO = ' ❯ No, exit\n   Yes, I trust this folder'
const YES = '   No, exit\n ❯ Yes, I trust this folder'
const WARNING = '  WARNING: Loading development channels\n  ❯ 1. I am using this for local development\n    2. Exit'

function scripted(panes: string[]) {
  const calls: string[][] = []
  let i = 0
  const exec = execOf((cmd) => {
    calls.push(cmd)
    if (cmd[1] === 'capture-pane') return { code: 0, out: panes[Math.min(i++, panes.length - 1)] ?? '' }
    return { code: 0, out: '' }
  })
  const pressed = () => calls.filter((c) => c[1] === 'send-keys').map((c) => c[4])
  return { exec, calls, pressed }
}

describe('confirmStartupPrompts', () => {
  const run = (panes: string[], finished = () => false, trust = false) => {
    const s = scripted(panes)
    return { ...s, done: confirmStartupPrompts(s.exec, '%3', { trust, finished }, instant) }
  }

  test('waits through the trust prompt, then presses Enter once on the channel warning', async () => {
    const r = run([YES, WARNING, WARNING])
    expect(await r.done).toBe(true)
    expect(r.calls.filter((c) => c[1] === 'send-keys')).toEqual([['tmux', 'send-keys', '-t', '%3', 'Enter']])
  })

  test('in a trusted folder it moves to yes on the trust prompt, confirms once, then the channel warning', async () => {
    const r = run([NO, YES, YES, WARNING], () => false, true)
    expect(await r.done).toBe(true)
    expect(r.pressed()).toEqual(['Down', 'Enter', 'Enter'])
  })

  test('outside the trusted folders it asks once and confirms when the answer is yes', async () => {
    let asked = 0
    let release: (v: boolean | undefined) => void = () => undefined
    const s = scripted([NO, NO, NO, YES, YES, WARNING])
    let polls = 0
    const done = confirmStartupPrompts(
      s.exec,
      '%3',
      {
        trust: false,
        finished: () => false,
        ask: () => {
          asked++
          return new Promise((r) => {
            release = r
          })
        },
      },
      () => {
        if (++polls === 2) release(true)
        return Promise.resolve()
      },
    )
    expect(await done).toBe(true)
    expect(asked).toBe(1)
    expect(s.pressed()).toEqual(['Down', 'Enter', 'Enter'])
  })

  test('a no answer presses Escape on the trust prompt', async () => {
    const s = scripted([NO, NO, NO, READY_NEEDLE])
    await confirmStartupPrompts(s.exec, '%3', { trust: false, finished: () => false, ask: () => Promise.resolve(false) }, () => Promise.resolve())
    expect(s.pressed()).toEqual(['Escape'])
  })

  test('answering in the terminal first aborts the pending question', async () => {
    let signal: AbortSignal | undefined
    const s = scripted([NO, 'loading', READY_NEEDLE])
    const ask = (given: AbortSignal) => {
      signal = given
      return new Promise<boolean>(() => undefined)
    }
    await confirmStartupPrompts(s.exec, '%3', { trust: false, finished: () => false, ask }, instant)
    expect(signal?.aborted).toBe(true)
  })

  test('does not press anything when the cursor is on Exit', async () => {
    const r = run(['  ❯ 2. Exit\n    1. I am using this for local development', READY_NEEDLE])
    expect(await r.done).toBe(false)
    expect(r.calls.filter((c) => c[1] === 'send-keys')).toEqual([])
  })

  test('stops when the session is ready, the pane is gone or claude exited', async () => {
    expect(await run([READY_NEEDLE]).done).toBe(false)
    expect(await run(['x'], () => true).done).toBe(false)
    const calls: string[][] = []
    const gone = await confirmStartupPrompts(
      execOf((cmd) => {
        calls.push(cmd)
        return { code: 1, out: '' }
      }),
      '%3',
      { trust: false, finished: () => false },
      instant,
    )
    expect(gone).toBe(false)
    expect(calls.length).toBe(1)
  })
})

describe('isTrustedDir', () => {
  test('matches the folder itself and anything under it, not look-alike siblings', () => {
    const dirs = ['/u/projects', '/u/work/']
    expect(isTrustedDir('/u/projects', dirs)).toBe(true)
    expect(isTrustedDir('/u/work/app/src', dirs)).toBe(true)
    expect(isTrustedDir('/u/projectsOld/x', dirs)).toBe(false)
    expect(isTrustedDir('/u/Downloads/x', dirs)).toBe(false)
    expect(isTrustedDir('/u/work/../Downloads', dirs)).toBe(false)
    expect(isTrustedDir('/u/x', [])).toBe(false)
  })
})
