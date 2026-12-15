import { expect, test } from 'bun:test'
import { formatToolResult } from '../../src/sync/files'

const result = (output: string, isError = false, summary = 'Bash') => formatToolResult({ output, tool: 'Bash', summary, isError, locale: 'tr' })

test('short output becomes pre', () => {
  expect(result('a<b')).toEqual({ html: '<pre>a&lt;b</pre>' })
})

test('5000-line output becomes a file with the summary caption', () => {
  const out = Array.from({ length: 5000 }, (_, i) => `l${String(i)}`).join('\n')
  const r = result(out, false, '$ seq 5000')
  expect(r).toEqual({ file: { name: 'Bash-output.txt', content: out }, caption: '$ seq 5000 · 5000 satır' })
})

test('short error output gets the cross prefix', () => {
  expect(result('bad', true)).toEqual({ html: '❌ <pre>bad</pre>' })
})

test('escape-heavy short output falls back to a file', () => {
  expect('file' in result('&'.repeat(2900))).toBe(true)
})

test('the caption escapes the summary and keeps the error prefix', () => {
  expect(result('x\n'.repeat(3000), false, '$ a <b>&')).toMatchObject({ caption: '$ a &lt;b&gt;&amp; · 3001 satır' })
  expect(result('x\n'.repeat(3000), true)).toMatchObject({ caption: '❌ Bash · 3001 satır' })
})

test('an empty output says so and the english catalog is used for english', () => {
  expect(result('')).toEqual({ html: '<pre>(boş)</pre>' })
  expect(formatToolResult({ output: 'x\n'.repeat(3000), tool: 'Bash', summary: 'ls', isError: false, locale: 'en' })).toMatchObject({
    caption: 'ls · 3001 lines',
  })
})

test('a tool name that is not a safe file name is cleaned and a missing one gets a plain name', () => {
  const big = 'x\n'.repeat(3000)
  expect(formatToolResult({ output: big, tool: 'mcp/a b', summary: 's', isError: false, locale: 'en' })).toMatchObject({ file: { name: 'mcp_a_b-output.txt' } })
  expect(formatToolResult({ output: big, summary: 's', isError: false, locale: 'en' })).toMatchObject({ file: { name: 'output.txt' } })
})
