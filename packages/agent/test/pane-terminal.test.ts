import { describe, expect, test } from 'bun:test'
import { PaneTerminal, inputBox, type ExecResult } from '../src/index'
import { OFFER } from './support/setup-offer'

const instant = () => Promise.resolve()

function pane(out = 'screen', code = 0) {
  const calls: string[][] = []
  const term = new PaneTerminal(
    (cmd) => {
      calls.push(cmd)
      return Promise.resolve({ code: cmd[1] === 'capture-pane' ? code : 0, out })
    },
    { sleep: instant },
  )
  return { term, calls }
}

class FakeInput {
  input = ''
  swallowEnters = 0
  hideCaptures = 0
  offered = false
  accepted = false
  calls: string[][] = []
  exec = (cmd: string[]): Promise<ExecResult> => {
    this.calls.push(cmd)
    if (cmd[1] === 'capture-pane') {
      const shown = this.hideCaptures > 0 ? '' : this.input
      if (this.hideCaptures > 0) this.hideCaptures--
      const rule = '─'.repeat(20)
      return Promise.resolve({ code: 0, out: `⏺ earlier\n${this.offered ? OFFER : ''}${rule}\n❯ ${shown}\n${rule}\n  ⏵⏵ auto mode on` })
    }
    const keys = cmd.slice(4)
    if (this.offered) {
      this.accepted = keys[0] === 'Enter'
      this.offered = keys[0] !== 'Escape' && !this.accepted
    } else if (keys[0] === '-l') this.input += keys[2] ?? ''
    else if (keys[0] === 'C-u') this.input = ''
    else if (keys[0] === 'Enter') {
      if (this.swallowEnters > 0) this.swallowEnters--
      else this.input = ''
    }
    return Promise.resolve({ code: 0, out: '' })
  }
  sent(): string[][] {
    return this.calls.filter((c) => c[1] === 'send-keys').map((c) => c.slice(4))
  }
}

describe('PaneTerminal typing', () => {
  test('clears leftovers, types the text literally, presses Enter and confirms the input box emptied', async () => {
    const f = new FakeInput()
    f.input = '!old leftover'
    const term = new PaneTerminal(f.exec, { sleep: instant })
    expect(await term.run('%1', { type: '! ls -la; echo $HOME' })).toEqual({ ok: true })
    expect(f.sent()).toEqual([['C-u'], ['BSpace'], ['-l', '--', '! ls -la; echo $HOME'], ['Enter']])
    expect(f.input).toBe('')
  })

  test('closes the offer to set up auto mode instead of accepting it with the Enter of the text', async () => {
    const f = new FakeInput()
    f.offered = true
    expect(await new PaneTerminal(f.exec, { sleep: instant }).run('%1', { type: '!echo hi' })).toEqual({ ok: true })
    expect(f.accepted).toBe(false)
    expect(f.sent()).toEqual([['Escape'], ['C-u'], ['BSpace'], ['-l', '--', '!echo hi'], ['Enter']])
  })

  test('an offer that is only quoted in the conversation is left alone', async () => {
    const f = new FakeInput()
    f.offered = true
    const quoted = (cmd: string[]) =>
      cmd[1] === 'capture-pane' ? Promise.resolve({ code: 0, out: `${OFFER}\n⏺ that was the question\n${'─'.repeat(20)}\n❯ \n${'─'.repeat(20)}` }) : f.exec(cmd)
    await new PaneTerminal(quoted, { sleep: instant }).run('%1', { type: '!echo hi' })
    expect(f.sent()).not.toContainEqual(['Escape'])
  })

  test('an Enter swallowed as part of a paste is pressed once more; a stuck input fails after two Enters', async () => {
    const once = new FakeInput()
    once.swallowEnters = 1
    expect(await new PaneTerminal(once.exec, { sleep: instant }).run('%1', { type: '!echo hi' })).toEqual({ ok: true })
    expect(once.sent().filter((k) => k[0] === 'Enter')).toHaveLength(2)
    const stuck = new FakeInput()
    stuck.swallowEnters = 5
    expect(await new PaneTerminal(stuck.exec, { sleep: instant }).run('%1', { type: '!echo hi' })).toEqual({ ok: false })
    expect(stuck.sent().filter((k) => k[0] === 'Enter')).toHaveLength(2)
  })

  test('waits until the typed text shows in the input box before the first Enter', async () => {
    const f = new FakeInput()
    f.hideCaptures = 3
    expect(await new PaneTerminal(f.exec, { sleep: instant }).run('%1', { type: 'a slow paste' })).toEqual({ ok: true })
    const enterAt = f.calls.findIndex((c) => c[4] === 'Enter')
    const captures = f.calls.slice(0, enterAt).filter((c) => c[1] === 'capture-pane')
    expect(captures.length).toBeGreaterThanOrEqual(4)
  })

  test('text without letters or digits is submitted after a short settle without checking the box', async () => {
    const f = new FakeInput()
    const sleeps: number[] = []
    const term = new PaneTerminal(f.exec, { sleep: (ms) => Promise.resolve(void sleeps.push(ms)) })
    expect(await term.run('%1', { type: '!?! 🙂' })).toEqual({ ok: true })
    expect(f.sent().at(-1)).toEqual(['Enter'])
    expect(f.calls.filter((c) => c[1] === 'capture-pane')).toHaveLength(1)
    expect(sleeps).toEqual([150])
  })

  test('a Turkish line with emoji and wide characters is recognised in the input box and submitted', async () => {
    const f = new FakeInput()
    const text = 'Şehir İstanbul mu? 🙂 東京 ışık ÇÖĞÜŞ'
    expect(await new PaneTerminal(f.exec, { sleep: instant }).run('%1', { type: text })).toEqual({ ok: true })
    expect(f.sent()).toEqual([['C-u'], ['BSpace'], ['-l', '--', text], ['Enter']])
    const stuck = new FakeInput()
    stuck.swallowEnters = 5
    expect(await new PaneTerminal(stuck.exec, { sleep: instant }).run('%1', { type: text })).toEqual({ ok: false })
  })

  test('a failing send or capture is reported as not ok', async () => {
    const calls: string[][] = []
    const failing = new PaneTerminal((cmd) => (calls.push(cmd), Promise.resolve({ code: 1, out: '' })), { sleep: instant })
    expect(await failing.run('%1', { type: 'x' })).toEqual({ ok: false })
    expect(calls.map((c) => c[1])).toEqual(['capture-pane', 'send-keys'])
  })
})

describe('PaneTerminal keys and screen', () => {
  test('presses keys and returns the screen afterwards', async () => {
    const { term, calls } = pane('menu')
    expect(await term.run('%1', { keys: ['Down'], screen: true })).toEqual({ ok: true, screen: 'menu' })
    expect(calls.map((c) => c[1])).toEqual(['send-keys', 'capture-pane'])
  })

  test('literal text is sent after an option terminator', async () => {
    const { term, calls } = pane()
    expect(await term.run('%1', { text: '-R foo' })).toEqual({ ok: true })
    expect(calls).toEqual([['tmux', 'send-keys', '-t', '%1', '-l', '--', '-R foo']])
  })

  test('a failed capture is reported', async () => {
    const { term } = pane('', 1)
    expect(await term.run('%1', { screen: true })).toEqual({ ok: false })
  })
})

describe('inputBox', () => {
  test('returns the lines between the last two rules, or the last five lines without rules', () => {
    const rule = '─'.repeat(12)
    expect(inputBox(`a\n${rule}\n❯ typed\n${rule}\nfooter`)).toBe('❯ typed')
    expect(inputBox('1\n2\n3\n4\n5\n6\n7')).toBe('3\n4\n5\n6\n7')
  })
})
