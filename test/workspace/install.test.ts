import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..')
const installer = join(root, 'install.sh')
const runnable = (process.platform === 'darwin' || existsSync('/run/systemd/system')) && process.getuid?.() !== 0
const maybe = runnable ? test : test.skip
let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'scherff-install-'))
  const stubs = join(dir, 'stubs')
  mkdirSync(stubs)
  mkdirSync(join(dir, 'home'))
  for (const name of ['bun', 'tmux', 'git', 'claude', 'loginctl']) {
    writeFileSync(join(stubs, name), name === 'bun' ? '#!/bin/sh\n[ "$1" = --version ] && echo 1.4.0\nexit 0\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  }
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function runInstaller(...args: string[]) {
  const result = Bun.spawnSync(['sh', installer, ...args], {
    env: {
      PATH: `${join(dir, 'stubs')}:${process.env.PATH ?? ''}`,
      HOME: join(dir, 'home'),
      SCHERFF_DIR: join(dir, 'scherff-dir'),
      SCHERFF_BIN_DIR: join(dir, 'bin'),
    },
    stdin: 'ignore',
  })
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() }
}

maybe('the installer writes executable scherff and scherff-ls commands that run the checkout', () => {
  const result = runInstaller()
  expect(result.code).toBe(0)
  const shim = join(dir, 'bin', 'scherff-ls')
  expect(statSync(shim).mode & 0o111).not.toBe(0)
  expect(readFileSync(shim, 'utf8')).toContain(`${root}/packages/agent/bin/scherff-ls.ts`)
  expect(readFileSync(join(dir, 'bin', 'scherff'), 'utf8')).toContain(`${root}/packages/cli/bin/scherff.ts`)
})

maybe('running the installer again rewrites a stale scherff-ls command', () => {
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin', 'scherff-ls'), 'stale', { mode: 0o755 })
  expect(runInstaller().code).toBe(0)
  expect(readFileSync(join(dir, 'bin', 'scherff-ls'), 'utf8')).toContain('scherff-ls.ts')
})

maybe('a dry run announces scherff-ls without writing it', () => {
  const result = runInstaller('--dry-run')
  expect(result.out).toContain('would write')
  expect(result.out).toContain('scherff-ls')
  expect(existsSync(join(dir, 'bin'))).toBe(false)
})

maybe('uninstall removes the scherff-ls command', () => {
  expect(runInstaller().code).toBe(0)
  expect(runInstaller('--uninstall').code).toBe(0)
  expect(existsSync(join(dir, 'bin', 'scherff-ls'))).toBe(false)
  expect(existsSync(join(dir, 'bin', 'scherff'))).toBe(false)
})
