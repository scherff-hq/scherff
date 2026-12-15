import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { reactNativeWeb, webDefines } from '@scherff/ui/web'

const root = join(import.meta.dir, '..')
const out = join(root, 'dist')

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const result = await Bun.build({
  entrypoints: [join(root, 'src', 'index.html')],
  outdir: out,
  target: 'browser',
  minify: true,
  plugins: [reactNativeWeb],
  define: webDefines,
})
if (!result.success) throw new Error(`Desktop bundle failed: ${result.logs.map((log) => log.message).join('; ')}`)
