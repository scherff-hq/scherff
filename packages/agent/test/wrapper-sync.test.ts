import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { SyncApiReply, SyncApiRequest } from '@scherff/protocol'
import { askTrust, noticeText, setLocale, shouldSync, syncFromAgent, syncOnStart, WRAPPED_ENV, type SyncIo } from '../src/index'
import { setupApi, stopApis, waitFor } from './support/local'

beforeEach(() => {
  setLocale('en')
})
afterEach(stopApis)

describe('shouldSync', () => {
  test('only the outer interactive bridged start syncs', () => {
    expect(shouldSync([], {}, true)).toBe(true)
    expect(shouldSync(['--resume', 'abc'], { TMUX: '/tmp/t' }, true)).toBe(true)
    expect(shouldSync([], {}, false)).toBe(false)
    expect(shouldSync(['-p', 'hi'], {}, true)).toBe(false)
    expect(shouldSync(['mcp', 'list'], {}, true)).toBe(false)
    expect(shouldSync([], { SCHERFF_LAUNCHED: '1' }, true)).toBe(false)
    expect(shouldSync([], { [WRAPPED_ENV]: '1' }, true)).toBe(false)
  })
})

describe('noticeText', () => {
  test('renders a notice code with its params through the catalog', () => {
    expect(noticeText({ code: 'sync_pulled', params: { machine: 'mac', branch: 'main', sha: 'abc1234' } })).toBe(
      'Fetched the latest state from mac (branch main @ abc1234)',
    )
    expect(noticeText({ code: 'sync_changes', params: { count: 2, ref: 'wip/x' } })).toBe('2 local changes carried over (wip/x)')
    expect(noticeText({ code: 'sync_timeout' })).toBe('Sync timed out, opened with the version here')
    setLocale('tr')
    expect(noticeText({ code: 'sync_busy' })).not.toBe('A session is already open in this folder, not synced')
  })

  test('a code without its own text is still shown', () => {
    expect(noticeText({ code: 'handoff_no_repo' })).toBe('scherff: sync notice handoff_no_repo')
  })
})

type Reply = SyncApiReply | undefined | (() => Promise<undefined>)

function setup(replies: Reply[], answers: (string | null)[] = [], noticeMs = 20) {
  const out: string[] = []
  const bodies: SyncApiRequest[] = []
  const queue = [...replies]
  const lines = [...answers]
  const io: SyncIo = {
    post: (body) => {
      bodies.push(body)
      const next = queue.shift()
      return typeof next === 'function' ? next() : Promise.resolve(next)
    },
    write: (text) => void out.push(text),
    readLine: () => Promise.resolve(lines.length > 0 ? (lines.shift() ?? null) : null),
    noticeMs,
  }
  return { io, out, bodies }
}

const choice = (name = 'mac', token = 'tok') => ({ choice: { name, token } })
const busy = { notices: [{ code: 'sync_busy' as const }] }
const BUSY = 'A session is already open in this folder, not synced\n'
const never = () => new Promise<undefined>(() => undefined)

function interrupt() {
  let fire: () => void = () => undefined
  const cancelled = new Promise<void>((resolve) => {
    fire = resolve
  })
  return {
    cancelled,
    fire: () => {
      fire()
    },
  }
}

describe('syncOnStart', () => {
  test('prints the rendered notice', async () => {
    const { io, out, bodies } = setup([busy])
    await syncOnStart('/w', io)
    expect(out.join('')).toBe(BUSY)
    expect(bodies).toEqual([{ cwd: '/w' }])
  })

  test('prints every notice of a reply on its own line', async () => {
    const { io, out } = setup([{ notices: [{ code: 'sync_busy' }, { code: 'sync_backed_up', params: { ref: 'wip/x' } }] }])
    await syncOnStart('/w', io)
    expect(out.join('')).toBe(`${BUSY}Local changes were backed up: wip/x\n`)
  })

  test('an empty reply or a failed request is silent', async () => {
    const a = setup([{}])
    await syncOnStart('/w', a.io)
    expect(a.out).toEqual([])
    const b = setup([undefined])
    await syncOnStart('/w', b.io)
    expect(b.out).toEqual([])
  })

  test('a slow reply prints the notice once', async () => {
    const slow = async () => {
      await Bun.sleep(80)
      return undefined
    }
    const { io, out } = setup([slow])
    await syncOnStart('/w', io)
    expect(out).toEqual(['Fetching the latest state from the other machine...\n'])
  })

  test('a fast failure never prints the notice', async () => {
    const { io, out } = setup([undefined])
    await syncOnStart('/w', io)
    await Bun.sleep(40)
    expect(out).toEqual([])
  })

  test('choice 2 asks, then posts remote with the token and prints the notice', async () => {
    const { io, out, bodies } = setup([choice(), busy], ['2'])
    await syncOnStart('/w', io)
    const text = out.join('')
    expect(text).toContain('mac and this machine both have unsaved work. Which one should I continue with?')
    expect(text).toContain('1) Keep the version here  2) Take the version from mac')
    expect(text).toContain('Number (1-2): ')
    expect(text.endsWith(BUSY)).toBe(true)
    expect(bodies).toEqual([{ cwd: '/w' }, { cwd: '/w', choice: 'remote', token: 'tok' }])
  })

  test('choice 1 posts local', async () => {
    const { io, bodies } = setup([choice(), {}], ['1'])
    await syncOnStart('/w', io)
    expect(bodies[1]).toEqual({ cwd: '/w', choice: 'local', token: 'tok' })
  })

  test('control characters from the hub are stripped from names and notices', async () => {
    const dirty = { notices: [{ code: 'sync_pulled' as const, params: { machine: 'm\u001b[2Jac\u0007', branch: 'x\r\n\u0000y\u009b', sha: 'abc' } }] }
    const { io, out } = setup([choice('m\u001b[2Jac\u0007', 't'), dirty], ['2'])
    await syncOnStart('/w', io)
    const text = out.join('')
    expect(text).toContain('2) Take the version from m[2Jac')
    expect(text.endsWith('Fetched the latest state from m[2Jac (branch xy @ abc)\n')).toBe(true)
    expect(/\p{Cc}/u.test(text.replaceAll('\n', ''))).toBe(false)
  })

  test('a second choice reply prints that the choice did not settle', async () => {
    const { io, out, bodies } = setup([choice(), choice('mac', 't2')], ['2'])
    await syncOnStart('/w', io)
    expect(out.join('').endsWith('The choice did not settle, opened with the version here\n')).toBe(true)
    expect(bodies).toHaveLength(2)
  })

  test('Ctrl-C while waiting skips the sync and returns without printing a notice', async () => {
    const { io, out, bodies } = setup([never], [], 10)
    const stop = interrupt()
    const done = syncOnStart('/w', { ...io, cancelled: stop.cancelled })
    await Bun.sleep(30)
    stop.fire()
    await done
    expect(out).toEqual(['Fetching the latest state from the other machine...\n'])
    expect(bodies).toEqual([{ cwd: '/w' }, { cwd: '/w', cancel: true }])
  })

  test('Ctrl-C waits for the cancel reply and says once that the running sync is finishing', async () => {
    let finish: () => void = () => undefined
    const slow = () =>
      new Promise<undefined>((resolve) => {
        finish = () => {
          resolve(undefined)
        }
      })
    const { io, out, bodies } = setup([never, slow], [], 10)
    const stop = interrupt()
    let returned = false
    const done = syncOnStart('/w', { ...io, cancelled: stop.cancelled }).then(() => void (returned = true))
    await Bun.sleep(30)
    stop.fire()
    await Bun.sleep(50)
    expect(returned).toBe(false)
    expect(bodies).toEqual([{ cwd: '/w' }, { cwd: '/w', cancel: true }])
    expect(out).toEqual(['Fetching the latest state from the other machine...\n', 'Finishing the running sync...\n'])
    finish()
    await done
    expect(returned).toBe(true)
  })

  test('Ctrl-C at the choice prompt skips the sync without a choice request', async () => {
    const { io, bodies } = setup([choice(), busy])
    const stop = interrupt()
    const out: string[] = []
    const done = syncOnStart('/w', {
      ...io,
      write: (text) => void out.push(text),
      readLine: () => new Promise<string | null>(() => undefined),
      cancelled: stop.cancelled,
    })
    await Bun.sleep(10)
    stop.fire()
    await done
    expect(bodies).toEqual([{ cwd: '/w' }, { cwd: '/w', cancel: true }])
    expect(out.join('')).not.toContain('already open')
  })

  test('an invalid answer asks once more, a second invalid answer or end of input means local', async () => {
    const a = setup([choice(), {}], ['x', '2'])
    await syncOnStart('/w', a.io)
    expect(a.bodies[1]).toMatchObject({ choice: 'remote' })
    const b = setup([choice(), {}], ['x', 'y'])
    await syncOnStart('/w', b.io)
    expect(b.bodies[1]).toMatchObject({ choice: 'local' })
    const c = setup([choice(), {}], [])
    await syncOnStart('/w', c.io)
    expect(c.bodies[1]).toMatchObject({ choice: 'local' })
  })
})

describe('syncFromAgent', () => {
  function clientIo() {
    const out: string[] = []
    let fire: () => void = () => undefined
    return {
      out,
      io: {
        write: (text: string) => void out.push(text),
        readLine: () => Promise.resolve(null),
        interrupt: (handler: () => void) => {
          fire = handler
          return () => undefined
        },
      },
      sigint: () => {
        fire()
      },
    }
  }

  test('asks the local agent over its socket and prints the rendered notice', async () => {
    const seen: SyncApiRequest[] = []
    const api = await setupApi({
      onSync: (req) => {
        seen.push(req)
        return Promise.resolve({ notices: [{ code: 'sync_busy' }] })
      },
    })
    const { io, out } = clientIo()
    await syncFromAgent(api.dir, '/work/x', io)
    expect(seen).toEqual([{ cwd: '/work/x' }])
    expect(out.join('')).toBe(BUSY)
  })

  test('an agent that is not running is silent', async () => {
    const { io, out } = clientIo()
    await syncFromAgent('/tmp/sh-nobody', '/work/x', io)
    expect(out).toEqual([])
  })

  test('Ctrl-C aborts the waiting request and sends the cancel request', async () => {
    const seen: SyncApiRequest[] = []
    const api = await setupApi({
      onSync: (req) => {
        seen.push(req)
        return req.cancel === true ? Promise.resolve({}) : new Promise<never>(() => undefined)
      },
    })
    const { io, sigint } = clientIo()
    const done = syncFromAgent(api.dir, '/work/x', io)
    await waitFor(() => seen.length === 1)
    sigint()
    await done
    expect(seen).toEqual([{ cwd: '/work/x' }, { cwd: '/work/x', cancel: true }])
  })
})

describe('askTrust', () => {
  test('returns the answer of the agent, or nothing when it is absent or silent', async () => {
    const api = await setupApi({ onTrust: () => Promise.resolve(true) })
    expect(await askTrust(api.dir, '/work/x', new AbortController().signal)).toBe(true)
    const silent = await setupApi({ onTrust: () => Promise.resolve(undefined) })
    expect(await askTrust(silent.dir, '/work/x', new AbortController().signal)).toBeUndefined()
    expect(await askTrust('/tmp/sh-nobody', '/work/x', new AbortController().signal)).toBeUndefined()
  })
})
