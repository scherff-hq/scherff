import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentToHub } from '@scherff/protocol'
import { Launcher, PaneTerminal, QuestionTyper, READY_NEEDLE, TermStreams, findQuestion, type Question } from '../src/index'
import { privateTmux, tmuxAvailable, tmuxRequired, waitUntil } from './support/tmux'
import { rejection } from './support/exec'

const tmux = privateTmux()

const savedDir = process.env.SCHERFF_DIR

beforeAll(async () => {
  process.env.SCHERFF_DIR = join(tmux.dir, 'server-env-home')
  if (tmuxAvailable) await tmux.start()
  if (savedDir === undefined) Reflect.deleteProperty(process.env, 'SCHERFF_DIR')
  else process.env.SCHERFF_DIR = savedDir
})

afterAll(async () => {
  await tmux.dispose()
})

const sessions = async () => (await tmux.exec(['tmux', 'list-sessions', '-F', '#{session_name}'])).out.split('\n').filter((l) => l.startsWith(tmux.prefix))

const INPUT_BOX = `
printf '${READY_NEEDLE}\\n'
sleep 0.3
while :; do
  printf '\\033[2J\\033[H'
  printf '⏺ ready\\n'
  printf '────────────────────\\n'
  printf '❯ \\n'
  printf '────────────────────\\n'
  printf '\\033[2A\\033[3G'
  IFS= read -r line || exit 0
  printf '%s\\n' "$line" >> "$(dirname "$0")/received.txt"
done
`

const ASK_SCREEN = `
stty -icanon -echo
cat "$1"
dd bs=1 count=1 >> "$(dirname "$0")/keys.txt" 2>/dev/null
printf '\\033[2J\\033[3J\\033[H⏺ answered\\n❯ '
exec cat
`

const QUESTION = "İstanbul'a ışık 🙂 東京タワー için ÇÖĞÜŞ mı gidelim yarın akşam üzeri?"

describe('tmux availability', () => {
  test('tmux is installed when the run requires it', () => {
    if (tmuxRequired) expect(tmuxAvailable).toBe(true)
  })
})

describe.skipIf(!tmuxAvailable)('tmux isolation', () => {
  test('every command of the helper goes to its own server and none to the default one', async () => {
    const made = await tmux.exec(['tmux', 'new-session', '-d', '-s', `${tmux.prefix}probe`, '-x', '80', '-y', '24', 'sleep 30'])
    expect(made.code).toBe(0)
    const path = await tmux.exec(['tmux', 'display-message', '-p', '-t', `=${tmux.prefix}probe:`, '#{socket_path}'])
    expect(path.out.trim().endsWith(tmux.socket)).toBe(true)
    expect(await sessions()).toEqual([`${tmux.prefix}probe`])
    await tmux.exec(['tmux', 'kill-session', '-t', `=${tmux.prefix}probe`])
  })
})

describe.skipIf(!tmuxAvailable)('Launcher against a real tmux', () => {
  test('starts a named session under the private prefix, recognises its pane tree, and stops it', async () => {
    const wrapper = tmux.script('fake-claude', `printf '${READY_NEEDLE}\\n'\nexec cat`)
    const launcher = new Launcher(tmux.exec, wrapper, { prefix: tmux.prefix })
    const tag = await launcher.startNew(tmux.dir, 'real')
    const name = `${tmux.prefix}${tag.slice(0, 8)}`
    expect(await sessions()).toContain(name)
    expect(await launcher.isDetached(tag)).toBe(true)
    const pid = Number((await tmux.exec(['tmux', 'display-message', '-p', '-t', `=${name}:`, '#{pane_pid}'])).out.trim())
    expect(await launcher.isHosted(tag, pid)).toBe(true)
    expect(await launcher.isHosted(tag, process.pid)).toBe(false)
    const env = await tmux.exec(['tmux', 'show-environment', '-t', `=${name}`, 'SCHERFF_TAG'])
    expect(env.out.trim()).toBe(`SCHERFF_TAG=${tag}`)
    expect(await launcher.stopIfDetached(tag)).toBe(true)
    expect(await sessions()).not.toContain(name)
  })

  test('a pane on an already running server gets SCHERFF_DIR from the launcher, not from the server environment', async () => {
    const out = join(tmux.dir, 'seen-dir.txt')
    const wrapper = tmux.script('env-claude', `printf '%s' "$SCHERFF_DIR" > '${out}'\nprintf '${READY_NEEDLE}\\n'\nexec cat`)
    const home = join(tmux.dir, 'agent-home')
    const launcher = new Launcher(tmux.exec, wrapper, { prefix: tmux.prefix, home })
    await launcher.startNew(tmux.dir, 'env')
    expect(await waitUntil(() => existsSync(out))).toBe(true)
    expect(readFileSync(out, 'utf8')).toBe(home)
  })

  test('fails fast and cleans up when the wrapper dies before it is ready', async () => {
    const wrapper = tmux.script('dying', 'exit 3')
    const launcher = new Launcher(tmux.exec, wrapper, { prefix: tmux.prefix })
    expect(await rejection(launcher.startNew(tmux.dir))).not.toBe('')
    expect(launcher.expected.size).toBe(0)
  })
})

describe.skipIf(!tmuxAvailable)('PaneTerminal against a real tmux', () => {
  test('types a Turkish line with emoji into the input box, submits it once, and the program receives exactly it', async () => {
    const script = tmux.script('input-box', INPUT_BOX)
    const name = `${tmux.prefix}input`
    expect((await tmux.exec(['tmux', 'new-session', '-d', '-s', name, '-x', '100', '-y', '20', script])).code).toBe(0)
    const target = `=${name}:`
    expect(await waitUntil(async () => (await tmux.exec(['tmux', 'capture-pane', '-p', '-t', target])).out.includes('❯'))).toBe(true)
    const term = new PaneTerminal(tmux.exec)
    const text = 'Şehir İstanbul mu? 🙂 東京 ışık'
    expect(await term.run(target, { type: 'leftover to be cleared' })).toEqual({ ok: true })
    expect(await term.run(target, { type: text, screen: true })).toMatchObject({ ok: true })
    const received = readFileSync(join(tmux.dir, 'received.txt'), 'utf8').split('\n')
    expect(received.slice(0, 2)).toEqual(['leftover to be cleared', text])
  }, 30_000)
})

describe.skipIf(!tmuxAvailable)('question detection against a real tmux', () => {
  test('finds a wrapped Turkish, emoji and wide-character question by fingerprint, types the pick and sees it close', async () => {
    const script = tmux.script('ask-screen', ASK_SCREEN)
    const file = join(tmux.dir, 'question.txt')
    const screen = `${QUESTION}\n\n❯ 1. Evet 🙂\n  2. Hayır 東京\n  3. Type something.\n\nEnter to select · ↑/↓ to navigate · Esc to cancel\n`
    writeFileSync(file, screen)
    const name = `${tmux.prefix}ask`
    expect((await tmux.exec(['tmux', 'new-session', '-d', '-s', name, '-x', '60', '-y', '24', `${script} ${file}`])).code).toBe(0)
    const target = `=${name}:`
    const question: Question = { question: QUESTION, options: [{ label: 'Evet 🙂' }, { label: 'Hayır 東京' }] }
    const capture = () => tmux.exec(['tmux', 'capture-pane', '-p', '-J', '-S', '-200', '-t', target])
    expect(await waitUntil(async () => (await capture()).out.includes('Esc to cancel'))).toBe(true)
    const wrapped = await capture()
    expect(wrapped.out.split('\n').some((l) => l.includes('mı gidelim'))).toBe(true)
    expect((await tmux.exec(['tmux', 'capture-pane', '-p', '-t', target])).out.includes(QUESTION)).toBe(false)
    expect(findQuestion(wrapped.out, [question])).toBe('open')
    expect(findQuestion(wrapped.out, [{ question: 'Something else?', options: [{ label: 'Nope' }] }])).toBe('closed')
    const typer = new QuestionTyper(tmux.exec)
    expect(await typer.type(target, [question], [{ option: 1 }])).toBe('sent')
    expect(readFileSync(join(tmux.dir, 'keys.txt'), 'utf8')).toBe('2')
  }, 30_000)
})

describe.skipIf(!tmuxAvailable)('TermStreams against a real tmux', () => {
  test('streams a fast pane, accepts typed bytes through send-keys -H and ends when the session dies', async () => {
    const session = `${tmux.prefix}term`
    const loop = 'i=0; while [ $i -lt 100000 ]; do echo n$i; i=$((i+1)); done; echo FINISHED; cat'
    expect((await tmux.exec(['tmux', 'new-session', '-d', '-s', session, '-x', '100', '-y', '30', `sh -c '${loop}'`])).code).toBe(0)
    const sent: AgentToHub[] = []
    const make = () => new TermStreams({ exec: tmux.exec, send: (m) => (sent.push(m), true), spawn: tmux.spawn })
    const streams = make()
    const view = await streams.open(`=${session}:`, 'integration-1')
    expect(view).toMatchObject({ cols: 100, rows: 30 })
    const text = () =>
      sent
        .filter((m) => m.type === 'termData')
        .map((m) => m.data)
        .join('')
    expect(await waitUntil(() => text().includes('FINISHED'), 20_000)).toBe(true)
    expect(sent.filter((m) => m.type === 'termData').length).toBeGreaterThan(5)
    expect(text()).toMatch(/n9999\d/)
    await streams.input('integration-1', 'héllo wörld €\r')
    expect(await waitUntil(() => text().includes('héllo wörld €'))).toBe(true)
    streams.close('integration-1')
    expect(await waitUntil(async () => (await tmux.exec(['tmux', 'list-clients', '-t', `=${session}`])).out.trim() === '')).toBe(true)
    await make().open(`=${session}:`, 'integration-2')
    await tmux.exec(['tmux', 'kill-session', '-t', `=${session}`])
    expect(await waitUntil(() => sent.some((m) => m.type === 'termEnd' && m.streamId === 'integration-2'), 5000)).toBe(true)
  }, 60_000)
})
