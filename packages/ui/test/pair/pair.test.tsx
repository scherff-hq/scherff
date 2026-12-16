import { expect, test } from 'bun:test'
import { act } from 'react'
import { en, tr } from '@scherff/client'
import { renderUi } from '../render'
import { PairPage } from '../../src/auth/Pair'
import type { PairEnv } from '../../src/auth/Pair'
import { flush } from '../support'

const CODE = 'A'.repeat(42) + 'b'
const PAGE = 'https://hub.example.test/p/pair'

interface Rig {
  view: ReturnType<typeof renderUi>
  written: string[]
  q(selector: string): HTMLElement | null
  env: PairEnv
}

function envOf(
  options: { base?: string; hash?: string; language?: string; appId?: string; hubLocale?: string | null; clipboard?: 'ok' | 'fail' | 'none' },
  written: string[],
): PairEnv {
  const clipboard =
    options.clipboard === 'none'
      ? undefined
      : {
          writeText: (text: string) => {
            if (options.clipboard === 'fail') return Promise.reject(new Error('denied'))
            written.push(text)
            return Promise.resolve()
          },
        }
  return {
    href: `${PAGE}${options.hash ?? `#c=${CODE}`}`,
    base: options.base ?? '/p/',
    language: options.language ?? 'en-US',
    appId: options.appId ?? 'com.scherffhq.mobile',
    hubLocale: options.hubLocale === null ? undefined : (options.hubLocale ?? 'en'),
    clipboard,
  }
}

function rig(options: Parameters<typeof envOf>[0] = {}): Rig {
  const written: string[] = []
  const env = envOf(options, written)
  const view = renderUi(<PairPage env={env} />)
  return { view, written, env, q: (selector) => view.container.querySelector<HTMLElement>(selector) }
}

test('a valid link offers one button that opens the app with the hub, the code and the application id', () => {
  const page = rig()
  const open = page.q('a.pair-open')
  expect(open?.textContent).toBe(en['pair.open'])
  const hub = encodeURIComponent('https://hub.example.test/p/')
  const fallback = encodeURIComponent(`${PAGE}#c=${CODE}`)
  expect(open?.getAttribute('href')).toBe(
    `intent://pair?hub=${hub}&code=${CODE}#Intent;scheme=scherff;package=com.scherffhq.mobile;S.browser_fallback_url=${fallback};end`,
  )
  expect(page.q('.pair-invalid')).toBeNull()
  expect(document.title).toBe(en['pair.title'])
})

test('the preview application id goes into the package of the button', () => {
  const page = rig({ appId: 'com.scherffhq.mobile.preview' })
  expect(page.q('a.pair-open')?.getAttribute('href')).toContain(';package=com.scherffhq.mobile.preview;')
})

test('the page speaks the phone language, else the hub language, else English', () => {
  expect(rig({ language: 'tr-TR' }).q('a.pair-open')?.textContent).toBe(tr['pair.open'])
  expect(rig({ language: 'de-DE', hubLocale: 'tr' }).q('a.pair-open')?.textContent).toBe(tr['pair.open'])
  expect(rig({ language: 'de-DE', hubLocale: null }).q('a.pair-open')?.textContent).toBe(en['pair.open'])
  expect(rig({ language: 'en-GB', hubLocale: 'tr' }).q('a.pair-open')?.textContent).toBe(en['pair.open'])
  rig({ language: 'tr' })
  expect(document.documentElement.lang).toBe('tr')
})

test('the whole link can be copied with one button and the page says it worked', async () => {
  const page = rig()
  await act(async () => {
    page.q('.pair-copy')?.click()
    await flush()
  })
  expect(page.written).toEqual([`${PAGE}#c=${CODE}`])
  expect(page.q('.pair-status')?.textContent).toBe(en['pair.copied'])
  expect((page.q('.pair-link') as HTMLInputElement).value).toBe(`${PAGE}#c=${CODE}`)
  expect(page.view.container.textContent).toContain(en['pair.copy_hint'])
})

test('when the browser refuses to copy the page asks for a hand copy and selects the link', async () => {
  for (const clipboard of ['fail', 'none'] as const) {
    const page = rig({ clipboard })
    await act(async () => {
      page.q('.pair-copy')?.click()
      await flush()
    })
    expect(page.q('.pair-status')?.textContent).toBe(en['pair.copy_failed'])
    expect(page.written).toEqual([])
    page.view.unmount()
  }
})

test('a link without a valid code says so plainly and offers no button', () => {
  const bad = ['', '#', '#c=', '#c=short', `#c=${CODE}x`, `#c=${'A'.repeat(42)}!`, `#x=${CODE}`, `#c="><img src=x onerror=alert(1)>${'A'.repeat(30)}`]
  for (const hash of bad) {
    const page = rig({ hash })
    expect(page.q('.pair-invalid')?.textContent).toBe(en['pair.invalid'])
    expect(page.q('a')).toBeNull()
    expect(page.q('button')).toBeNull()
    expect(page.q('input')).toBeNull()
    expect(page.view.container.innerHTML).not.toContain('<img')
    page.view.unmount()
  }
})

test('the invalid text is Turkish for a Turkish phone', () => {
  expect(rig({ hash: '', language: 'tr-TR' }).q('.pair-invalid')?.textContent).toBe(tr['pair.invalid'])
})

test('a new link opened in the same tab replaces the old code', () => {
  const page = rig()
  const next = 'B'.repeat(42) + 'c'
  expect(page.q('a.pair-open')?.getAttribute('href')).toContain(`&code=${CODE}#`)
  page.view.rerender(<PairPage env={{ ...page.env, href: `${PAGE}#c=${next}` }} />)
  expect(page.q('a.pair-open')?.getAttribute('href')).toContain(`&code=${next}#`)
  expect(page.view.container.querySelectorAll('main')).toHaveLength(1)
})

test('a valid link also offers the desktop app through the scherff link with the hub and the code', () => {
  const page = rig()
  const open = page.q('a.pair-open-desktop')
  expect(open?.textContent).toBe(en['pair.open_desktop'])
  expect(open?.getAttribute('href')).toBe(`scherff://pair?hub=${encodeURIComponent('https://hub.example.test/p/')}&code=${CODE}`)
  expect(rig({ language: 'tr-TR' }).q('a.pair-open-desktop')?.textContent).toBe(tr['pair.open_desktop'])
})

test('the hub address comes from the base path and not from the page address, so the trial page pairs with the hub root', () => {
  const page = rig({ base: '/p/' })
  const trial = page.env
  const env = { ...trial, href: `https://hub.example.test/p/next/pair#c=${CODE}` }
  page.view.rerender(<PairPage env={env} />)
  expect(page.q('a.pair-open-desktop')?.getAttribute('href')).toBe(`scherff://pair?hub=${encodeURIComponent('https://hub.example.test/p/')}&code=${CODE}`)
})

test('an invalid link offers neither the phone nor the desktop button', () => {
  const page = rig({ hash: '#c=short' })
  expect(page.q('a.pair-open')).toBeNull()
  expect(page.q('a.pair-open-desktop')).toBeNull()
})
