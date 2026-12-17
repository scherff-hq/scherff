import { expect, test } from 'bun:test'
import { buildAssets } from '../src/server/assets'
import { securityHeaders } from '../src/server/headers'

test('the bundle has a rewritten index.html and hashed js, css and font files', async () => {
  const assets = await buildAssets()
  const names = [...assets.files.keys()]
  expect(names).toContain('index.html')
  expect(names.filter((n) => n.endsWith('.js')).length).toBeGreaterThan(0)
  expect(names.filter((n) => n.endsWith('.css')).length).toBeGreaterThan(0)
  expect(names.filter((n) => n.endsWith('.woff2')).length).toBe(2)
  for (const name of names.filter((n) => !n.endsWith('.html'))) expect(name).toMatch(/-[a-z0-9]{6,}\.[a-z0-9]+$/)
  const html = ['index.html', 'pair.html'].map((page) => new TextDecoder().decode(assets.files.get(page)?.body)).join('')
  for (const name of names.filter((n) => /\.(js|css)$/.test(n))) expect(html).toContain(name)
  expect(html).not.toContain('main.ts')
  expect(assets.files.get('index.html')?.immutable).toBe(false)
  expect(assets.files.get(names.find((n) => n.endsWith('.js')) ?? '')?.immutable).toBe(true)
})

test('the referrer policy is same-origin so form posts carry a real Origin', () => {
  expect(securityHeaders('http://127.0.0.1:7788')['referrer-policy']).toBe('same-origin')
})

test('the bundle carries the favicon as an svg file and the chat pattern in the stylesheet', async () => {
  const assets = await buildAssets()
  const svgs = [...assets.files].filter(([name]) => name.endsWith('.svg'))
  expect(svgs.some(([name]) => /^favicon-(?!unread)/.test(name))).toBe(true)
  for (const [, file] of svgs) expect(file.type).toContain('image/svg+xml')
  const css = [...assets.files]
    .filter(([name]) => name.endsWith('.css'))
    .map(([, file]) => new TextDecoder().decode(file.body))
    .join('\n')
  expect(css).toMatch(/background:[^;]*(url\(|image)/)
})

test('the bundle contains no node or bun import and no inline script', async () => {
  const assets = await buildAssets()
  for (const [name, file] of assets.files) {
    if (name.endsWith('.woff2')) continue
    const text = new TextDecoder().decode(file.body)
    expect(text).not.toMatch(/["']node:/)
    expect(text).not.toMatch(/["']bun["']/)
  }
  const html = new TextDecoder().decode(assets.files.get('index.html')?.body)
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
})

test('the policy blocks inline script, framing and foreign connections and lets chat media play from the hub', () => {
  const headers = securityHeaders('https://panel.example.test')
  expect(headers['content-security-policy']).toBe(
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; font-src 'self'; connect-src 'self' wss://panel.example.test; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  )
  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['referrer-policy']).toBe('same-origin')
  expect(securityHeaders('http://127.0.0.1:7788')['content-security-policy']).toContain("connect-src 'self' ws://127.0.0.1:7788;")
})

test('the bundle carries no schema library and no protocol code', async () => {
  const assets = await buildAssets()
  const script = [...assets.files].find(([name]) => name.endsWith('.js'))
  const text = new TextDecoder().decode(script?.[1].body)
  expect(text).not.toContain('ZodError')
  expect(text).not.toContain('@scherff/protocol')
})

test('the bundle carries the terminal stylesheet and the terminal library', async () => {
  const assets = await buildAssets()
  const decoded = [...assets.files].filter(([name]) => /\.(js|css)$/.test(name)).map(([name, file]) => [name, new TextDecoder().decode(file.body)] as const)
  expect(decoded.find(([name, text]) => name.endsWith('.css') && text.includes('.xterm'))).toBeDefined()
  expect(decoded.find(([name, text]) => name.endsWith('.js') && text.includes('applicationCursorKeysMode'))).toBeDefined()
})

test('the bundle has a second page for pairing, never cached hard, with its own script and style', async () => {
  const assets = await buildAssets()
  const page = assets.files.get('pair.html')
  expect(page?.immutable).toBe(false)
  const html = new TextDecoder().decode(page?.body)
  expect(html).toMatch(/<script[^>]*\bsrc="\.\/[^"]+\.js"/)
  expect(html).toMatch(/<link[^>]*href="\.\/[^"]+\.css"/)
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
  expect(html).not.toContain('pair.ts')
  const index = new TextDecoder().decode(assets.files.get('index.html')?.body)
  expect(index).not.toContain('scherff-app-id')
})
