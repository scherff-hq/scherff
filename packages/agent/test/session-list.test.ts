import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { listingRows, listingTable, localEndpoint, runPicker, runSessionList, selectionKeys, setLocale, type PickerIo, type SessionListing } from '../src/index'
import { execOf } from './support/exec'
import { setupApi, stopApis } from './support/local'

beforeEach(() => {
  setLocale('en')
})
afterEach(stopApis)

const listing = (over: Partial<SessionListing>): SessionListing => ({ tag: 't', title: 'x', cwd: '/x', status: 'idle', connected: true, ...over })

describe('listing table', () => {
  test('joins tmux panes with agent sessions by pane and shows unknown scherff sessions too', () => {
    const panes = ['%1|scherff-aaaa1111|1', '%2|scherff-bbbb2222|0', '%3|other|1', '%4|scherff-cccc3333|0'].join('\n')
    const rows = listingRows(
      panes,
      [
        listing({ tag: 't1', title: 'task work', cwd: '/home/u/code/demo', status: 'busy', pane: '%1', sessionId: '44a81017-85ea' }),
        listing({ tag: 't2', title: 'gate', cwd: '/srv/gate', pane: '%2' }),
        listing({ tag: 't3', title: 'old', cwd: '/x', status: 'ended', connected: false, pane: '%4' }),
      ],
      '/home/u',
      'scherff-',
    )
    expect(rows).toEqual([
      'TMUX              TITLE                       STATUS   FOLDER       SCREEN              CONVERSATION',
      'scherff-cccc3333  (not connected to Scherff)  -        -            in background       -',
      'scherff-bbbb2222  gate                        idle     /srv/gate    in background       -',
      'scherff-aaaa1111  task work                   working  ~/code/demo  open in a terminal  44a81017',
    ])
  })

  test('says so when no scherff tmux session is open', () => {
    expect(listingRows('%9|main|1', [], '/h', 'scherff-')).toEqual(['No open scherff tmux sessions.'])
  })

  test('only sessions with the configured prefix are listed', () => {
    const table = listingTable(['%1|work-aa|1', '%2|scherff-bb|1'].join('\n'), [], '/h', 'work-')
    expect(table.names).toEqual(['work-aa'])
  })

  test('a pane line survives a session name that contains the separator and gives back its tmux names', () => {
    const table = listingTable(['%1|scherff-aa|bb|0', '%2|scherff-cc|1'].join('\n'), [], '/h', 'scherff-')
    expect(table.names).toEqual(['scherff-aa|bb', 'scherff-cc'])
  })

  test('texts follow the locale and columns are measured in characters', () => {
    setLocale('tr')
    const [head, row] = listingRows('%1|scherff-aa|0', [listing({ title: 'çalışma', pane: '%1', status: 'awaiting_answer', cwd: '/ö' })], '/h', 'scherff-')
    expect(head).toContain('KONU')
    expect(row).toContain('cevap bekliyor')
    expect(row?.indexOf('/ö')).toBe(head?.indexOf('KLASÖR'))
  })
})

describe('selectionKeys', () => {
  test('arrows and j/k move and wrap, enter attaches, q and Ctrl-C quit', () => {
    expect(selectionKeys('\x1b[B', 0, 3)).toEqual({ at: 1 })
    expect(selectionKeys('j', 2, 3)).toEqual({ at: 0 })
    expect(selectionKeys('\x1b[A', 0, 3)).toEqual({ at: 2 })
    expect(selectionKeys('k', 1, 3)).toEqual({ at: 0 })
    expect(selectionKeys('\r', 2, 3)).toEqual({ at: 2, attach: true })
    expect(selectionKeys('q', 1, 3)).toEqual({ at: 1, quit: true })
    expect(selectionKeys('\x03', 1, 3)).toEqual({ at: 1, quit: true })
    expect(selectionKeys('x', 1, 3)).toEqual({ at: 1 })
  })

  test('a chunk with several keys applies them in order and stops at enter', () => {
    expect(selectionKeys('jj\rj', 0, 5)).toEqual({ at: 2, attach: true })
  })
})

describe('runSessionList', () => {
  const panes = '%1|scherff-aaaa1111|1\n'

  test('prints the plain table from the agent answer and a fake tmux, never the real tmux', async () => {
    const api = await setupApi({ listSessions: () => [listing({ title: 'task work', pane: '%1', sessionId: 'abcdef12-0000' })] })
    const calls: string[][] = []
    const out: string[] = []
    const code = await runSessionList({
      home: api.dir,
      userHome: '/home/u',
      prefix: 'scherff-',
      plain: true,
      exec: execOf((cmd) => {
        calls.push(cmd)
        return { code: 0, out: panes }
      }),
      write: (line) => out.push(line),
      warn: () => undefined,
    })
    expect(code).toBe(0)
    expect(out[0]).toContain('TMUX')
    expect(out[1]).toContain('task work')
    expect(out[1]).toContain('abcdef12')
    expect(calls[0]?.slice(0, 3)).toEqual(['tmux', 'list-panes', '-a'])
    expect(localEndpoint(api.dir).socketPath.startsWith('/tmp/sh-')).toBe(true)
  })

  test('an agent that does not answer is a warning and the table still shows tmux sessions', async () => {
    const out: string[] = []
    const warnings: string[] = []
    const home = '/tmp/sh-nobody'
    await runSessionList({
      home,
      userHome: '/h',
      prefix: 'scherff-',
      plain: true,
      exec: execOf(() => ({ code: 0, out: panes })),
      write: (l) => out.push(l),
      warn: (l) => warnings.push(l),
    })
    expect(warnings).toEqual(['scherff: agent is not answering, showing tmux only'])
    expect(out[1]).toContain('(not connected to Scherff)')
  })

  test('says so and exits 0 when no tmux session is open', async () => {
    const out: string[] = []
    const code = await runSessionList({
      home: '/tmp/sh-none',
      userHome: '/h',
      prefix: 'scherff-',
      plain: true,
      exec: execOf(() => ({ code: 1, out: '' })),
      write: (l) => out.push(l),
      warn: () => undefined,
    })
    expect(code).toBe(0)
    expect(out).toEqual(['No open scherff tmux sessions.'])
  })
})

describe('runPicker', () => {
  const table = { lines: ['HEAD', 'row-a', 'row-b'], names: ['scherff-a', 'scherff-b'] }

  function picker(attachCode = 0) {
    const out: string[] = []
    const warnings: string[] = []
    const raw: boolean[] = []
    const attached: string[] = []
    let feed: (chunk: string) => void = () => undefined
    const io: PickerIo = {
      write: (text) => void out.push(text),
      warn: (text) => void warnings.push(text),
      setRaw: (on) => void raw.push(on),
      onKey: (handler) => {
        feed = handler
      },
      attach: (name) => {
        attached.push(name)
        return attachCode
      },
    }
    return {
      io,
      out,
      warnings,
      raw,
      attached,
      key: (chunk: string) => {
        feed(chunk)
      },
    }
  }

  test('moves the highlight, attaches the chosen session and gives the terminal back', async () => {
    const p = picker()
    const done = runPicker(table, p.io)
    p.key('j')
    p.key('\r')
    expect(await done).toBe(0)
    expect(p.attached).toEqual(['scherff-b'])
    expect(p.raw).toEqual([true, false])
    const screen = p.out.join('')
    expect(screen).toContain('\x1b[1m> row-a\x1b[0m')
    expect(screen).toContain('\x1b[1m> row-b\x1b[0m')
    expect(screen).toContain('Up/Down select, Enter attach, q quit')
    expect(screen.endsWith('\x1b[?25h')).toBe(true)
  })

  test('q quits without attaching', async () => {
    const p = picker()
    const done = runPicker(table, p.io)
    p.key('q')
    expect(await done).toBe(0)
    expect(p.attached).toEqual([])
    expect(p.raw).toEqual([true, false])
  })

  test('a failed attach is reported with the session name and keeps its exit code', async () => {
    const p = picker(1)
    const done = runPicker(table, p.io)
    p.key('\r')
    expect(await done).toBe(1)
    expect(p.warnings).toEqual(['scherff: could not attach to session scherff-a'])
  })
})
