import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupDirs } from './support/sessions'
import { privateTmux, tmuxAvailable, waitUntil } from './support/tmux'
import { WRAPPER_BIN, wrapperRoot, type WrapperRoot } from './support/wrapper'

const tmux = privateTmux()

beforeAll(async () => {
  if (tmuxAvailable) await tmux.start()
})

afterAll(async () => {
  await tmux.dispose()
})

afterEach(cleanupDirs)

const connectionRoot = () => wrapperRoot([], { locale: 'en', accounts: [{ id: 'c1', api: { kind: 'openai', hub: { base: 'https://hub.test/c' } } }] })

async function inTerminal(name: string, root: WrapperRoot, env: string, args: string) {
  const session = `${tmux.prefix}${name}`
  const vars = `env -u TMUX -u SCHERFF_ACCOUNT -u SCHERFF_LAUNCHED -u SCHERFF_WRAPPED HOME='${root.userHome}' SCHERFF_DIR='${root.home}' ${env}`
  const script = tmux.script(name, `${vars} '${process.execPath}' --no-env-file '${WRAPPER_BIN}' ${args}\necho "EXIT=$?"\nexec sleep 30`)
  const made = await tmux.exec(['tmux', 'new-session', '-d', '-s', session, '-x', '200', '-y', '50', script])
  expect(made.code).toBe(0)
  const screen = async () => (await tmux.exec(['tmux', 'capture-pane', '-p', '-t', `=${session}:`])).out
  const shows = async (needle: string) => {
    await waitUntil(async () => (await screen()).includes(needle))
    expect(await screen()).toContain(needle)
  }
  const send = (...keys: string[]) => tmux.exec(['tmux', 'send-keys', '-t', `=${session}:`, ...keys])
  return { screen, shows, send }
}

describe.skipIf(!tmuxAvailable)('a connection without a model in a terminal', () => {
  test('a known account is refused before the wrapper opens its own tmux session', async () => {
    for (const [name, env, args] of [
      ['forced', 'SCHERFF_ACCOUNT=c1', ''],
      ['flag', '', '--account=2'],
    ] as const) {
      const root = connectionRoot()
      const log = join(root.home, 'tmux-calls')
      writeFileSync(join(root.home, 'tmux'), `#!/bin/sh\necho "$@" >> '${log}'\n`, { mode: 0o755 })
      const pane = await inTerminal(name, root, `PATH='${root.home}':/usr/bin:/bin ${env}`, args)
      await pane.shows('EXIT=2')
      expect(await pane.screen()).toContain('scherff: Pick a model with --model')
      expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('')
    }
  })

  test('an account picked inside the session keeps the message until a key is pressed', async () => {
    const pane = await inTerminal('picked', connectionRoot(), 'SCHERFF_WRAPPED=1', '')
    await pane.shows('Number (1-2)')
    await pane.send('2', 'Enter')
    await pane.shows('Press any key to close')
    expect(await pane.screen()).toContain('scherff: Pick a model with --model')
    await Bun.sleep(300)
    expect(await pane.screen()).not.toContain('EXIT=')
    await pane.send('q')
    await pane.shows('EXIT=2')
  })
})
