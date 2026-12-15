import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BunPlugin } from 'bun'

const ROOT = join(import.meta.dir, '..')
const EXTENSIONS = ['.web.tsx', '.web.ts']
const RELATIVE = /(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])(\.\.?\/[^'"]+)\2/g

function webSibling(base: string): boolean {
  return EXTENSIONS.some((extension) => existsSync(`${base}${extension}`))
}

export function reactNativeWebPath(): string {
  return Bun.resolveSync('react-native-web/dist/index.js', ROOT)
}

export function webSpecifiers(source: string, file: string): string {
  return source.replace(RELATIVE, (whole: string, lead: string, quote: string, path: string) => {
    const bare = path.replace(/\.[jt]sx?$/, '')
    return webSibling(join(dirname(file), bare)) ? `${lead}${quote}${bare}.web${quote}` : whole
  })
}

export const reactNativeWeb: BunPlugin = {
  name: 'react-native-web',
  setup(build) {
    build.onResolve({ filter: /^react-native$/ }, () => ({ path: reactNativeWebPath() }))
    build.onResolve({ filter: /^\.\.?\// }, ({ path, importer }) => {
      const base = join(dirname(importer), path.replace(/\.[jt]sx?$/, ''))
      const found = EXTENSIONS.map((extension) => `${base}${extension}`).find((candidate) => existsSync(candidate))
      return found === undefined ? undefined : { path: found }
    })
  },
}

export const webDefines = { global: 'globalThis', __DEV__: 'false', 'process.env.NODE_ENV': '"production"' }
