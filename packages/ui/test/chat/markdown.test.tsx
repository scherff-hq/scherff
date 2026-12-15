import { expect, test } from 'bun:test'
import { setUiLocale } from '@scherff/client'
import { BubbleContext } from '../../src/chat/bubble-context'
import { Markdown } from '../../src/chat/Markdown'
import { renderUi } from '../render'
import { act } from './support'

function show(source: string, openUrl: (url: string) => void = () => undefined) {
  setUiLocale('en')
  return renderUi(
    <BubbleContext.Provider value={{ own: false, locale: 'en', id: 'm' }}>
      <Markdown source={source} />
    </BubbleContext.Provider>,
    { host: { openUrl } },
  )
}

test('a script tag in markdown shows as text and never becomes an element', () => {
  const view = show('before <script>alert(1)</script> after')
  expect(view.container.querySelector('script')).toBeNull()
  expect(view.container.textContent).toContain('<script>alert(1)</script>')
})

test('raw html blocks and inline handlers are escaped, not parsed', () => {
  const view = show('<img src=x onerror=alert(1)>\n\n<div onclick="x()">hi</div>\n\n![alt text](https://example.test/a.png)')
  expect(view.container.querySelector('img')).toBeNull()
  expect(view.container.querySelector('div[onclick]')).toBeNull()
  expect(view.container.textContent).toContain('<img src=x onerror=alert(1)>')
  expect(view.container.textContent).toContain('alt text')
})

test('links keep http, https and mailto only and open in a new tab without opener', () => {
  const opened: string[] = []
  const view = show(
    '[a](https://example.test) [b](mailto:x@example.test) [c](javascript:alert(1)) [d](data:text/html,x) [e](http://example.test)',
    (url) => void opened.push(url),
  )
  const links = view.queryAllByRole('link')
  expect(links.map((link) => link.textContent)).toEqual(['a', 'b', 'e'])
  expect(view.container.querySelector('a[href]')).toBeNull()
  for (const link of links) {
    act(() => {
      link.click()
    })
  }
  expect(opened).toEqual(['https://example.test', 'mailto:x@example.test', 'http://example.test'])
})

test('only allowlisted tags and attributes survive', () => {
  const view = show('# Title\n\n**bold** *em* ~~del~~ `code`\n\n- [x] done\n- [ ] open\n\n> quote\n\n```\nblock\n```')
  for (const word of ['Title', 'bold', 'em', 'del', 'code', 'done', 'open', 'quote', 'block']) expect(view.container.textContent).toContain(word)
  expect(view.queryAllByRole('checkbox')).toHaveLength(2)
  expect(view.queryAllByRole('heading')).toHaveLength(1)
  expect(
    [...view.container.querySelectorAll('*')].every(
      (node) => !node.hasAttribute('onclick') && !['script', 'iframe', 'img', 'svg'].includes(node.tagName.toLowerCase()),
    ),
  ).toBe(true)
})

test('tables are wrapped for horizontal scrolling and keep their alignment', () => {
  const view = show('| a | b |\n|:--|--:|\n| 1 | 2 |')
  expect(view.queryAllByTestId(/^cell-\d+-\d+$/)).toHaveLength(4)
  const right = [...view.container.querySelectorAll('*')].filter((node) => (node as HTMLElement).style.textAlign === 'right')
  const left = [...view.container.querySelectorAll('*')].filter((node) => (node as HTMLElement).style.textAlign === 'left')
  expect(right.map((node) => node.textContent)).toEqual(['b', '2'])
  expect(left.map((node) => node.textContent)).toEqual(['a', '1'])
})

test('single newlines become line breaks', () => {
  expect(show('one\ntwo').container.textContent).toContain('one\ntwo')
})

test('the sanitizer drops every tag and attribute outside the allowlist, keeping the text of unknown elements', () => {
  const view = show(
    '<p onclick="x()" style="color:red" class="c">a<iframe src="https://x.test">inner</iframe><svg><circle/></svg><a href="javascript:x()" onclick="y()">b</a><img src="x" onerror="z()"><script>boom()</script></p>',
  )
  for (const tag of ['iframe', 'svg', 'script', 'img', 'a', 'p[onclick]', '[style*="color:red"]', '[onerror]'])
    expect(view.container.querySelector(tag)).toBeNull()
  expect(view.container.textContent).toContain('inner')
  expect(view.container.textContent).toContain('boom()')
  expect(view.container.textContent).toContain('<iframe src="https://x.test">')
})

test('a list item body sizes from its text so a list never squeezes the bubble on native', () => {
  const view = show('- first point\n- second point')
  for (const marker of view.getAllByTestId('marker')) {
    const body = marker.nextElementSibling as HTMLElement
    expect(getComputedStyle(body).flexBasis).not.toBe('0%')
    expect(getComputedStyle(body).flexGrow).toBe('1')
  }
})
