import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { reactNativeWeb, webDefines } from '@scherff/ui/web'

interface Asset {
  body: Uint8Array
  type: string
  immutable: boolean
}

export interface Assets {
  files: Map<string, Asset>
}

const PAGES = new Set(['index.html', 'pair.html'])
const ENTRIES = ['index.html', 'pair.html'].map((name) => join(import.meta.dir, '..', '..', '..', 'ui', 'web', name))
const INLINE_FONT = /url\(["']?data:font\/woff2;base64,([A-Za-z0-9+/=]+)["']?\)/g

function extractFonts(css: string, files: Map<string, Asset>): string {
  return css.replace(INLINE_FONT, (_whole, encoded: string) => {
    const body = new Uint8Array(Buffer.from(encoded, 'base64'))
    const name = `font-${createHash('sha256').update(body).digest('hex').slice(0, 8)}.woff2`
    files.set(name, { body, type: 'font/woff2', immutable: true })
    return `url("./${name}")`
  })
}

export async function buildAssets(): Promise<Assets> {
  const result = await Bun.build({ entrypoints: ENTRIES, target: 'browser', minify: true, plugins: [reactNativeWeb], define: webDefines })
  if (!result.success) throw new Error(`Web bundle failed: ${result.logs.map((log) => log.message).join('; ')}`)
  const files = new Map<string, Asset>()
  for (const output of result.outputs) {
    const name = output.path.replace(/^\.\//, '')
    const text = output.type.startsWith('text/css') ? extractFonts(await output.text(), files) : undefined
    const body = text === undefined ? new Uint8Array(await output.arrayBuffer()) : new TextEncoder().encode(text)
    files.set(name, { body, type: output.type, immutable: !PAGES.has(name) })
  }
  return { files }
}
