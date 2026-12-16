import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

test('the web adapter source mentions no Telegram word or module', () => {
  const files = walk(join(import.meta.dir, '..', 'src')).filter((path) => /\.(ts|css|html|json)$/.test(path))
  expect(files.length).toBeGreaterThan(20)
  const hits = files.filter((path) => /telegram/i.test(readFileSync(path, 'utf8')))
  expect(hits).toEqual([])
})
