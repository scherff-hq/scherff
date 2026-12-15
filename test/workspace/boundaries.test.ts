import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { allowedImports } from '../../scripts/boundaries'

const packagesDir = join(import.meta.dir, '..', '..', 'packages')
const directories = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)

function scherffDependencies(directory: string): string[] {
  const manifest = JSON.parse(readFileSync(join(packagesDir, directory, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
  return Object.keys(manifest.dependencies ?? {})
    .filter((name) => name.startsWith('@scherff/'))
    .map((name) => name.slice('@scherff/'.length))
    .sort()
}

test('every package directory is in the boundary table and the table has no extras', () => {
  expect(directories.sort()).toEqual(Object.keys(allowedImports).sort())
})

for (const directory of directories) {
  test(`${directory} declares exactly the scherff packages the table allows`, () => {
    const allowed: string[] = directory in allowedImports ? allowedImports[directory as keyof typeof allowedImports] : []
    expect(scherffDependencies(directory)).toEqual([...allowed].sort())
  })
}
