import { expect, test } from 'bun:test'
import { clipEscaped, escapeAttr, escapeHtml, renderPre } from '../../src/render/html'

test('escapeHtml escapes the three characters Telegram needs and leaves quotes alone', () => {
  expect(escapeHtml('<script>alert("x") & more</script>')).toBe('&lt;script&gt;alert("x") &amp; more&lt;/script&gt;')
})

test('escapeAttr also escapes double quotes', () => {
  expect(escapeAttr('a"b<c>&')).toBe('a&quot;b&lt;c&gt;&amp;')
})

test('renderPre wraps escaped text', () => {
  expect(renderPre('a<b')).toBe('<pre>a&lt;b</pre>')
})

test('clipEscaped measures the escaped length and marks the cut', () => {
  expect(clipEscaped('short', 10)).toBe('short')
  const clipped = clipEscaped('&'.repeat(100), 50)
  expect(clipped.length).toBeLessThanOrEqual(50)
  expect(clipped.endsWith('…')).toBe(true)
  expect(clipped.replaceAll('&amp;', '&').replace('…', '')).toBe('&'.repeat(clipped.split('&amp;').length - 1))
})

test('clipEscaped never cuts inside an entity or a surrogate pair', () => {
  for (let max = 3; max < 30; max++) {
    const clipped = clipEscaped('<😀&>'.repeat(10), max)
    expect(clipped.length).toBeLessThanOrEqual(max)
    expect(clipped).not.toMatch(/&[a-z]*$/)
    expect(clipped).not.toMatch(/[\uD800-\uDBFF]…?$/)
  }
})
