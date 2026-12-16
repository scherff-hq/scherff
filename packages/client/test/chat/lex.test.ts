import { expect, test } from 'bun:test'
import { decodeEntities, lexMarkdown, parseMarkdown } from '../../src/index'

test('the lexer uses the same options as the html parser', () => {
  const tokens = lexMarkdown('one\ntwo')
  const first = tokens[0]
  expect(first?.type).toBe('paragraph')
  expect(parseMarkdown('one\ntwo')).toContain('<br>')
  expect(JSON.stringify(tokens)).toContain('"type":"br"')
})

test('entities decode the way a browser shows them', () => {
  expect(decodeEntities('a &amp; b &lt;i&gt; &quot;x&quot; &#39;y&#39; &#x41;&#66; &copy; &nbsp;|')).toBe('a & b <i> "x" \'y\' AB ©  |')
  expect(decodeEntities('&unknownname; &#xZZ; 5 & 6')).toBe('&unknownname; &#xZZ; 5 & 6')
})

test('every named entity of the HTML 4 set decodes', () => {
  expect(decodeEntities('&Aacute;&szlig;&yuml;&divide;&iexcl;&frac34;&THORN;')).toBe('Áßÿ÷¡¾Þ')
  expect(decodeEntities('&alpha;&Omega;&sigmaf;&rarr;&hArr;&hearts;&le;&infin;&forall;&loz;')).toBe('αΩς→⇔♥≤∞∀◊')
  expect(decodeEntities('&bull;&lsquo;&rdquo;&euro;&OElig;&scaron;&thinsp;&permil;&fnof;&circ;&tilde;')).toBe('•‘”€ŒšZ‰ƒˆ˜'.replace('Z', ' '))
  expect(decodeEntities('&notanentity; &Alpha &amp')).toBe('&notanentity; &Alpha &amp')
})

test('the named entity table has the whole HTML 4 set', async () => {
  const { NAMED_ENTITIES } = await import('../../src/chat/entities')
  expect(NAMED_ENTITIES.size).toBeGreaterThanOrEqual(253)
})
