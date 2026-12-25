import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLAUDE_MODELS, claudeModel, claudeModelId } from '../src/claude/models'
import { AgentState, Launcher, READY_NEEDLE, SessionTable } from '../src/index'
import type { SessionHint } from '../src/index'
import type { ModelPick } from '../src/tmux/model-menu'
import { command, done, errorOf, session, setup, tick } from './support/core'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const answer = (model: string, effort?: string): string =>
  `${JSON.stringify({ type: 'assistant', ...(effort === undefined ? {} : { effort }), message: { model, usage: { input_tokens: 10 } } })}\n`

function tables(hint?: SessionHint) {
  const dir = tempDir()
  const path = join(dir, 't.jsonl')
  const file = join(dir, 'state.json')
  const open = (tag: string, use = hint): SessionTable => {
    const table = new SessionTable({ state: new AgentState(file), projectsDir: dir, hint: () => use })
    table.onBridgeHello({ tag, cwd: '/x' })
    return table
  }
  const hook = (table: SessionTable, tag: string, name: string) =>
    table.applyHook({ tag, hook_event_name: name, session_id: 'sid', cwd: '/x', transcript_path: path })?.modelChoice
  return {
    open,
    hook,
    write: (text: string) => {
      writeFileSync(path, text)
    },
    stored: () => new AgentState(file).modelForSession('sid'),
  }
}

describe('Claude models', () => {
  test('every offered id names a model and a level', () => {
    expect(CLAUDE_MODELS.length).toBe(20)
    expect(CLAUDE_MODELS[0]).toEqual({ id: 'opus[low]', label: 'Opus (low)' })
    expect(claudeModel('sonnet[xhigh]')).toEqual({ id: 'sonnet', effort: 'xhigh' })
    expect(claudeModel('sonnet[1m]')).toBeUndefined()
    expect(claudeModel('claude-opus-5-6')).toBeUndefined()
  })

  test('the model and level of an answer become the offered id', () => {
    expect(claudeModelId('claude-opus-5-6', 'high')).toBe('opus[high]')
    expect(claudeModelId('claude-opus-5-6', undefined)).toBeUndefined()
    expect(claudeModelId('<synthetic>', 'high')).toBeUndefined()
    expect(claudeModelId('gpt-6-luna', 'high')).toBeUndefined()
  })
})

describe('model of a Claude session', () => {
  test('a session nobody chose a model for shows the one that answered and stores nothing', () => {
    const t = tables()
    const table = t.open('a')
    t.write(answer('claude-sonnet-5-6', 'medium'))
    expect(t.hook(table, 'a', 'Stop')).toBe('sonnet[medium]')
    expect(t.stored()).toBeUndefined()
  })

  test('the model chosen at the start is shown at once and kept for the next opening', () => {
    const t = tables({ model: 'opus[max]' })
    const table = t.open('a')
    expect(table.get('a')?.modelChoice).toBe('opus[max]')
    t.hook(table, 'a', 'SessionStart')
    expect(t.stored()).toBe('opus[max]')
    expect(t.open('b', { sessionId: 'sid' }).get('b')?.modelChoice).toBe('opus[max]')
  })

  test('a change wins over older answers and follows what the terminal answers with later', () => {
    const t = tables()
    const table = t.open('a')
    t.write(answer('claude-haiku-5-5', 'low'))
    t.hook(table, 'a', 'Stop')
    const s = table.get('a')
    if (s === undefined) throw new Error('no session')
    table.models.pick(s, 'opus[high]')
    expect(t.stored()).toBe('opus[high]')
    table.onBridgeHello({ tag: 'a', cwd: '/x' })
    expect(s.modelChoice).toBe('opus[high]')
    t.write(answer('claude-sonnet-5-6', 'low'))
    expect(t.hook(table, 'a', 'Stop')).toBe('sonnet[low]')
    expect(t.stored()).toBe('sonnet[low]')
  })
})

describe('starting and changing', () => {
  test('the launcher passes the level and hands the choice to the session', async () => {
    const calls: string[][] = []
    const launcher = new Launcher(
      (cmd) => {
        calls.push(cmd)
        return Promise.resolve({ code: 0, out: READY_NEEDLE })
      },
      '/w/claude-scherff',
      { newId: () => 'abcd1234', home: '/h', sleep: () => Promise.resolve() },
    )
    await launcher.startNew('/x', undefined, undefined, { id: 'opus', effort: 'high' })
    expect(calls[0]?.slice(-5)).toEqual(['/w/claude-scherff', '--model', 'opus', '--effort', 'high'])
    expect(launcher.expected.get('abcd1234')?.model).toBe('opus[high]')
  })

  function menuSetup(result: ModelPick, over: Parameters<typeof session>[0] = { pane: '%7' }) {
    const log: unknown[] = []
    const s = setup(
      {
        modelMenu: {
          pick: (pane, wanted) => {
            log.push([pane, wanted])
            return Promise.resolve(result)
          },
        },
        claudeModels: { offered: CLAUDE_MODELS, of: (id) => (id === 'sid-1' ? 'opus[high]' : undefined), pick: (tag, model) => log.push(['kept', tag, model]) },
      },
      (f) => (f.sessions = [session(over)]),
    )
    return { s, log }
  }

  test('changing the model works in the terminal menu and is kept', async () => {
    const { s, log } = menuSetup('set')
    done(await command(s, 'setModel', { tag: 'tag-1', model: 'sonnet[low]' }))
    expect(log).toEqual([
      ['%7', { id: 'sonnet', effort: 'low' }],
      ['kept', 'tag-1', 'sonnet[low]'],
    ])
  })

  test('a refused model and a menu that did not work are told apart and nothing is kept', async () => {
    const refused = menuSetup('refused')
    expect(errorOf(await command(refused.s, 'setModel', { tag: 'tag-1', model: 'fable[low]' }))).toMatchObject({
      code: 'model_unavailable',
      params: { model: 'Fable' },
    })
    const stuck = menuSetup('stuck')
    expect(errorOf(await command(stuck.s, 'setModel', { tag: 'tag-1', model: 'opus[low]' })).code).toBe('model_not_changed')
    expect([...refused.log, ...stuck.log].flat()).not.toContain('kept')
  })

  test('a working session, one without a terminal and an unknown model are not touched', async () => {
    const busy = menuSetup('set', { pane: '%7', status: 'busy' })
    expect(errorOf(await command(busy.s, 'setModel', { tag: 'tag-1', model: 'opus[low]' })).code).toBe('session_not_connected')
    const bare = menuSetup('set', {})
    expect(errorOf(await command(bare.s, 'setModel', { tag: 'tag-1', model: 'opus[low]' })).code).toBe('session_not_connected')
    const odd = menuSetup('set')
    expect(errorOf(await command(odd.s, 'setModel', { tag: 'tag-1', model: 'opus' })).code).toBe('model_unavailable')
    expect([...busy.log, ...bare.log, ...odd.log]).toEqual([])
  })

  test('a chosen model comes back when the session is opened again', async () => {
    const { s } = menuSetup('set', { connected: false, status: 'ended' })
    done(await command(s, 'resume', { provider: 'claude', cwd: '/x/demo', sessionId: 'sid-1' }))
    expect(s.fakes.called('resume')).toEqual([['resume', '/x/demo', 'sid-1', undefined, undefined, 'opus']])
  })

  test('only signed in subscription accounts offer the models', async () => {
    const s = setup(
      { claudeModels: { offered: CLAUDE_MODELS, of: () => undefined, pick: () => undefined } },
      (f) =>
        (f.accounts = [
          { id: 'default', isDefault: true },
          { id: 'out', isDefault: false, loggedIn: false },
        ]),
    )
    s.core.onAccountsChanged()
    await tick()
    const sent = s.received.flatMap((m) => (m.type === 'accounts' ? [m.accounts.map((a) => a.models?.length)] : [])).at(-1)
    expect(sent).toEqual([20, undefined])
  })
})
