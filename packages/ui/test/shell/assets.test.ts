import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { faviconSvg, faviconUri } from '../../src/assets/favicon'
import { faviconUnreadSvg } from '../../src/assets/favicon-unread'
import { patternSvg } from '../../src/assets/pattern'

const UI = join(import.meta.dir, '../..')
const read = (path: string): string => readFileSync(path, 'utf8')

test('the app icon, the unread icon and the chat pattern match the files of the web shell', () => {
  expect(faviconSvg).toBe(read(join(UI, 'web/favicon.svg')).trim())
  expect(patternSvg).toBe(read(join(UI, 'web/pattern.svg')).trim())
  expect(faviconUri.startsWith('data:image/svg+xml,')).toBe(true)
  expect(faviconUnreadSvg).toContain('cx="50" cy="14" r="13"')
})

test('the Roboto variable fonts and their licence ship with the web shell', () => {
  for (const name of ['roboto-latin.woff2', 'roboto-latin-ext.woff2', 'OFL.txt']) {
    expect(readFileSync(join(UI, 'assets/fonts', name)).length).toBeGreaterThan(0)
  }
  const css = read(join(UI, 'web/base.css'))
  expect(css.match(/@font-face/g)).toHaveLength(2)
  expect(css).toContain('font-weight: 100 900')
  expect(css).toContain('font-display: swap')
  expect(css).toContain('roboto-latin-ext.woff2')
  expect(css).toContain('unicode-range')
})

test('the page shell has the old viewport, theme colour, icon and a single mount point', () => {
  const html = read(join(UI, 'web/index.html'))
  expect(html).toContain('lang="en"')
  expect(html).toContain('width=device-width, initial-scale=1, viewport-fit=cover')
  expect(html).toContain('name="theme-color" content="#212121"')
  expect(html).toContain('href="./favicon.svg"')
  expect(html.match(/id="scherff-app"/g)).toHaveLength(1)
})

test('the pairing page keeps the viewport, theme colour and the application id and locale placeholders', () => {
  const html = read(join(UI, 'web/pair.html'))
  expect(html).toContain('width=device-width, initial-scale=1, viewport-fit=cover')
  expect(html).toContain('name="theme-color" content="#212121"')
  expect(html).toContain('name="scherff-app-id" content="__APP_ID__"')
  expect(html).toContain('name="scherff-locale" content="__LOCALE__"')
})

test('the base sheet keeps border-box sizing, the button reset, the thin scrollbar and the resize cursor', () => {
  const base = read(join(UI, 'web/base.css'))
  expect(base).toContain('box-sizing: border-box')
  expect(base).toContain('-webkit-tap-highlight-color: transparent')
  expect(base).toMatch(/button \{[^}]*background: none;[^}]*border: 0;[^}]*cursor: pointer/)
  expect(base).toMatch(/::-webkit-scrollbar \{\s*width: 6px;\s*height: 6px/)
  expect(base).toMatch(/::-webkit-scrollbar-thumb \{[^}]*border-radius: 3px/)
  expect(base).toMatch(/body \{[^}]*font: 16px\/1\.3125 var\(--font\)[^}]*overflow: hidden/)
  const app = read(join(UI, 'web/app.css'))
  expect(app).toMatch(/body\.resizing \{\s*cursor: col-resize;\s*user-select: none/)
  expect(app).toMatch(/body\.resizing \* \{\s*transition: none !important/)
})

test('the pairing sheet keeps its column, buttons and copy section', () => {
  const css = read(join(UI, 'web/pair.css'))
  expect(css).toContain('max-width: 480px')
  expect(css).toContain('border-top: 1px solid var(--rule)')
  expect(css).toContain('font: 13px/1.3 monospace')
  expect(css).toMatch(/\.pair-open \{[^}]*border-radius: 24px/)
})

test('the picture thumbnails and the pressable roles keep their hover cursors in the web stylesheet', () => {
  const css = read(join(UI, 'web/app.css'))
  expect(css).toMatch(/\[data-testid='file-image'\] \*\s*\{[^}]*cursor: zoom-in/)
  expect(css).toMatch(/\[role='button'\][^{]*\{[^}]*cursor: pointer/)
})
