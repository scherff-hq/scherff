import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './sessions'

export interface FakePluginFolder {
  dir: string
  module: string
  stopFile: string
}

export function writeFakeAgentPlugin(name = 'fake'): FakePluginFolder {
  const dir = join(tempDir(), 'plugin')
  mkdirSync(dir, { recursive: true })
  const stopFile = join(dir, 'stopped')
  const module = join(dir, 'index.js')
  const source = [
    "import { writeFileSync } from 'node:fs'",
    'export function createAgentPlugin(options) {',
    '  let ctx',
    '  return {',
    `    name: ${JSON.stringify(name)},`,
    '    start(context) {',
    '      ctx = context',
    "      ctx.send('started', { options })",
    '    },',
    '    receive(kind, payload) {',
    "      ctx.send('echo', { kind, payload })",
    '    },',
    '    stop() {',
    `      writeFileSync(${JSON.stringify(stopFile)}, 'stopped')`,
    '    },',
    '  }',
    '}',
    '',
  ].join('\n')
  writeFileSync(module, source)
  return { dir, module, stopFile }
}

export function writeModuleWithout(): string {
  const dir = tempDir()
  const module = join(dir, 'empty.js')
  writeFileSync(module, 'export const nothing = 1\n')
  return module
}
