import { afterEach, describe, expect, test } from 'bun:test'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalJson, fingerprint } from '../src/toolkit/fingerprint'
import { Manifest } from '../src/toolkit/manifest'
import { cleanupDirs, tempDir } from './support/sessions'
import { put } from './support/toolkit'

afterEach(cleanupDirs)

describe('manifest', () => {
  test('missing file loads empty and saves with mode 600', () => {
    const path = join(tempDir(), 'toolkit', 'manifest.json')
    const manifest = Manifest.load(path)
    expect(manifest.forFile('/f')).toEqual([])
    manifest.set('/f', 'a', fingerprint({ x: 1 }))
    manifest.save()
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(Manifest.load(path).find('/f', 'a')?.sha256).toBe(fingerprint({ x: 1 }))
  })

  test('set replaces and delete removes', () => {
    const manifest = Manifest.load(join(tempDir(), 'm.json'))
    manifest.set('/f', 'a', fingerprint(1))
    manifest.set('/f', 'a', fingerprint(2))
    manifest.set('/g', 'a', fingerprint(3))
    expect(manifest.forFile('/f')).toHaveLength(1)
    manifest.delete('/f', 'a')
    expect(manifest.find('/f', 'a')).toBeUndefined()
    expect(manifest.find('/g', 'a')).toBeDefined()
  })

  test('a corrupt manifest is rejected rather than treated as empty', () => {
    const path = join(tempDir(), 'm.json')
    put(path, '{"entries":[{"file":"/f"}]}')
    expect(() => Manifest.load(path)).toThrow()
  })

  test('canonical json ignores key order and undefined values', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}')
    expect(fingerprint({ a: 1, b: 2 })).toBe(fingerprint({ b: 2, a: 1 }))
  })
})
