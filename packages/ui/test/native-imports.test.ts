import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { dirname, join, resolve } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const STATEMENT = /^\s*(?:import|export)\s+(type\s+)?([^'"]*?)\s*from\s*['"](\.[^'"]*)['"]/gm

export function valueSpecifiers(source: string): string[] {
  const found: string[] = []
  for (const match of source.matchAll(STATEMENT)) {
    if (match[1] !== undefined) continue
    const clause = (match[2] ?? '').replace(/[{}]/g, ',')
    const names = clause
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '')
    if (names.length > 0 && names.every((name) => name.startsWith('type '))) continue
    found.push(match[3] ?? '')
  }
  return found
}

export function selfImports(file: string, source: string): string[] {
  const own = file.replace(/\.native\.(tsx?)$/, '')
  return valueSpecifiers(source).filter((specifier) => resolve(dirname(file), specifier) === own)
}

test('the scanner flags a value import of the plain sibling and ignores type imports', () => {
  const file = '/x/Avatar.native.tsx'
  expect(selfImports(file, "import { avatarColors } from './Avatar'\n")).toEqual(['./Avatar'])
  expect(selfImports(file, "import { type AvatarProps, avatarColors } from './Avatar'\n")).toEqual(['./Avatar'])
  expect(selfImports(file, "import type { AvatarProps } from './Avatar'\n")).toEqual([])
  expect(selfImports(file, "import { type AvatarProps } from './Avatar'\n")).toEqual([])
  expect(selfImports(file, "export type { AvatarProps } from './Avatar'\n")).toEqual([])
  expect(selfImports(file, "import { avatarColors } from './avatarColors'\n")).toEqual([])
})

test('no native file imports a value from the plain module it replaces, Metro would resolve that to the native file itself', async () => {
  const files = [...new Glob('**/*.native.{ts,tsx}').scanSync(SRC)]
  expect(files.length).toBeGreaterThan(20)
  for (const name of files) {
    const file = join(SRC, name)
    expect(selfImports(file, await Bun.file(file).text()), name).toEqual([])
  }
})

test('the native ask dialog with a text field sits inside the keyboard frame so its buttons stay above the keyboard', async () => {
  const source = await Bun.file(join(SRC, 'list', 'Ask.native.tsx')).text()
  expect(source).toMatch(/import \{ KeyboardFrame \} from '\.\.\/chat\/KeyboardFrame'/)
  expect(source).toMatch(/<KeyboardFrame>[\s\S]*testID="ask-input"[\s\S]*<\/KeyboardFrame>/)
})
