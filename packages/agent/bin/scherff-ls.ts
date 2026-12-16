#!/usr/bin/env -S bun --no-env-file
import { homedir } from 'node:os'
import { loadAgentConfig } from '../src/config/agent-config'
import { scherffHome } from '../src/config/home'
import { resolveLocale, setLocale } from '../src/i18n/t'
import { DEFAULT_TMUX_PREFIX } from '../src/tmux/launcher'
import { runSessionList } from '../src/session-list'
import { terminalPicker } from '../src/session-picker'
import { runCommand } from '../src/util/exec'

const home = scherffHome(process.env)
const config = (() => {
  try {
    return loadAgentConfig(home)
  } catch {
    return undefined
  }
})()
setLocale(resolveLocale(config?.locale, process.env))

const plain = process.argv.includes('--list') || process.env.SCHERFF_TAG !== undefined || !process.stdin.isTTY || !process.stdout.isTTY
const code = await runSessionList({
  home,
  userHome: homedir(),
  prefix: config?.tmuxPrefix ?? DEFAULT_TMUX_PREFIX,
  plain,
  exec: runCommand,
  write: (line) => {
    console.log(line)
  },
  warn: (line) => process.stderr.write(`${line}\n`),
  interactive: terminalPicker,
})
process.exit(code)
