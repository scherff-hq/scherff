import { join } from 'node:path'

const HERE = import.meta.dir
const XTERM_CSS = join(HERE, '..', 'node_modules', '@xterm', 'xterm', 'css', 'xterm.css')

export async function buildTerminalPage(): Promise<string> {
  const built = await Bun.build({ entrypoints: [join(HERE, 'page.ts')], target: 'browser', minify: true, define: { 'process.env.NODE_ENV': '"production"' } })
  if (!built.success) throw new Error(`Terminal page failed: ${built.logs.map((log) => log.message).join('; ')}`)
  const script = (await built.outputs[0]?.text()) ?? ''
  const template = await Bun.file(join(HERE, 'index.html')).text()
  const css = await Bun.file(XTERM_CSS).text()
  return template.replace('/*XTERM_CSS*/', () => css).replace('/*PAGE_SCRIPT*/', () => script.replaceAll('</script', '<\\/script'))
}

if (import.meta.main) {
  const html = await buildTerminalPage()
  await Bun.write(join(HERE, 'html.generated.ts'), `export const TERMINAL_PAGE_HTML = ${JSON.stringify(html)}\n`)
}
