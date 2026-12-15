import { expect, test } from 'bun:test'
import { TERMINAL_PAGE_HTML } from '../../terminal-page/html.generated'
import { buildTerminalPage } from '../../terminal-page/build'

test('the phone web view page is one self contained document that is up to date with its sources', async () => {
  const fresh = await buildTerminalPage()
  expect(TERMINAL_PAGE_HTML).toBe(fresh)
  expect(fresh).toContain('id="screen"')
  expect(fresh).toContain('__scherffReceive')
  expect(fresh).not.toMatch(/<script[^>]*src=/)
  expect(fresh).not.toMatch(/<link[^>]*href=/)
})
