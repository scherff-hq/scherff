import { afterEach, expect, test } from 'bun:test'
import { securityHeaders } from '../src/server/headers'
import { ORIGIN } from './api-support'
import { newCode, pairBody, postPair, sites, upSite } from './pair-support'
import { cleanRigs } from '@scherff/sdk/testing'

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

const APP_ID = /<meta name="scherff-app-id" content="([^"]*)"/

test('the pair page opens without a login and carries the application id, the same policy and no cache', async () => {
  const up = await upSite()
  const response = await fetch(`${up.site.base}/pair`)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/html')
  expect(response.headers.get('cache-control')).toBe('no-cache')
  expect(response.headers.get('content-security-policy')).toBe(securityHeaders(ORIGIN)['content-security-policy'] ?? null)
  const html = await response.text()
  expect(APP_ID.exec(html)?.[1]).toBe('com.scherffhq.mobile')
  expect(html).not.toContain('__')
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
})

test('a preview application id from the options reaches the page', async () => {
  const up = await upSite({ appId: 'com.scherffhq.mobile.preview' })
  expect(APP_ID.exec(await (await fetch(`${up.site.base}/pair`)).text())?.[1]).toBe('com.scherffhq.mobile.preview')
})

test('the hub language reaches the page so the text can follow it', async () => {
  const up = await upSite({ locale: 'tr' })
  expect(/<meta name="scherff-locale" content="([^"]*)"/.exec(await (await fetch(`${up.site.base}/pair`)).text())?.[1]).toBe('tr')
})

test('the page also answers HEAD, under a base path, and its script and style are served', async () => {
  const up = await upSite({ basePath: '/hub/' })
  const head = await fetch(`${up.site.base}/hub/pair`, { method: 'HEAD' })
  expect(head.status).toBe(200)
  expect(await head.text()).toBe('')
  const html = await (await fetch(`${up.site.base}/hub/pair`)).text()
  const assets = [...html.matchAll(/(?:src|href)="\.\/([^"]+\.(?:js|css))"/g)].map((match) => match[1] ?? '')
  expect(assets.length).toBeGreaterThanOrEqual(2)
  for (const name of assets) expect((await fetch(`${up.site.base}/hub/${name}`)).status).toBe(200)
})

test('pair.html is the same page and never shows the raw template', async () => {
  const up = await upSite()
  const html = await (await fetch(`${up.site.base}/pair.html`)).text()
  expect(APP_ID.exec(html)?.[1]).toBe('com.scherffhq.mobile')
})

test('opening the page with a code in the link leaves the code usable', async () => {
  const up = await upSite()
  const code = newCode(up)
  const opened = await fetch(`${up.site.base}/pair?c=${code}`)
  expect(opened.status).toBe(200)
  await opened.text()
  expect((await postPair(up, pairBody(code))).status).toBe(200)
})

test('other methods on the page are refused', async () => {
  const up = await upSite()
  const response = await fetch(`${up.site.base}/pair`, { method: 'PUT' })
  expect(response.status).toBe(405)
})
