import { reactNativeWeb, webDefines } from '../web/resolve'

const port = Number(process.argv[2] ?? 8951)
const web = `${import.meta.dir}/../web`
const fonts = `${import.meta.dir}/../assets/fonts`

const built = await Bun.build({
  entrypoints: [`${import.meta.dir}/phone-entry.tsx`],
  target: 'browser',
  minify: true,
  plugins: [reactNativeWeb],
  define: webDefines,
})
if (!built.success) {
  for (const log of built.logs) console.error(log)
  process.exit(1)
}
const script = (await built.outputs[0]?.text()) ?? ''
const page =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Scherff phone layout</title><div id="root"></div><script src="/app.js"></script>'

Bun.serve({
  hostname: '127.0.0.1',
  port,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/app.js') return new Response(script, { headers: { 'content-type': 'text/javascript' } })
    if (path === '/pattern.svg') return new Response(Bun.file(`${web}/pattern.svg`), { headers: { 'content-type': 'image/svg+xml' } })
    if (path.startsWith('/fonts/')) return new Response(Bun.file(`${fonts}/${path.slice('/fonts/'.length)}`))
    return new Response(page, { headers: { 'content-type': 'text/html' } })
  },
})

console.log(`phone preview http://127.0.0.1:${String(port)}`)
