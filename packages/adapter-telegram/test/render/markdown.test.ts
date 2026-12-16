import { expect, test } from 'bun:test'
import { markdownToHtml } from '../../src/render/markdown'

const W = 36

test('markdownToHtml escapes <script>', () => {
  const [chunk] = markdownToHtml('<script>alert(1)</script> & more', W)
  expect(chunk).toBe('&lt;script&gt;alert(1)&lt;/script&gt; &amp; more')
})

test('markdownToHtml inline code and bold', () => {
  expect(markdownToHtml('a **b** `c<d` **e', W)).toEqual(['a <b>b</b> <code>c&lt;d</code> **e'])
})

test('italics, headings, lists and links stay literal', () => {
  expect(markdownToHtml('# Title\n- *item* [x](http://a.b)', W)).toEqual(['# Title\n- *item* [x](http://a.b)'])
})

test('markdownToHtml splits 10k chars into chunks each at most 4096', () => {
  const md = Array.from({ length: 100 }, (_, i) => `para ${String(i)} ${'x'.repeat(90)}`).join('\n\n')
  const chunks = markdownToHtml(md, W)
  expect(chunks.length).toBeGreaterThan(1)
  for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(4096)
  expect(chunks.join('')).toContain('para 99')
})

test('markdownToHtml splits one huge paragraph', () => {
  const chunks = markdownToHtml('y'.repeat(10000), W)
  for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(4096)
  expect(chunks.join('').length).toBe(10000)
})

test('a 10 000 character reply splits into three ordered chunks', () => {
  const words = Array.from({ length: 1700 }, (_, i) => `w${String(i).padStart(4, '0')}`).join(' ')
  const chunks = markdownToHtml(words.slice(0, 10000), W)
  expect(chunks.length).toBe(3)
  const joined = chunks.join(' ')
  const order = [...joined.matchAll(/w(\d{4})/g)].map((m) => Number(m[1]))
  expect(order).toEqual([...order].sort((a, b) => a - b))
})

test('code fence becomes <pre> and the language tag is dropped', () => {
  expect(markdownToHtml('before\n```ts\nconst a = 1 < 2;\n```\nafter', W)).toEqual(['before\n\n<pre>const a = 1 &lt; 2;</pre>\n\nafter'])
})

test('huge code block closes and reopens <pre> across chunks', () => {
  const code = Array.from({ length: 1500 }, (_, i) => `line ${String(i)} &`).join('\n')
  const chunks = markdownToHtml('```\n' + code + '\n```', W)
  expect(chunks.length).toBeGreaterThan(1)
  for (const chunk of chunks) {
    expect(chunk.length).toBeLessThanOrEqual(4096)
    expect(chunk.startsWith('<pre>')).toBe(true)
    expect(chunk.endsWith('</pre>')).toBe(true)
    expect(chunk.split('<pre>').length).toBe(2)
  }
})

test('a 10 000 character code block splits into three chunks with balanced <pre>', () => {
  const chunks = markdownToHtml('```\n' + 'a'.repeat(9990) + '\n```', W)
  expect(chunks.length).toBe(3)
  for (const chunk of chunks) {
    expect(chunk.split('<pre>').length).toBe(2)
    expect(chunk.split('</pre>').length).toBe(2)
  }
})

test('a narrow plain table becomes an aligned box in <pre>', () => {
  const md = 'Sonuç:\n\n| Test | Durum |\n|---|:---:|\n| /ekran | tamam |\n| `! komut` | **iyi** |\n\nBitti.'
  expect(markdownToHtml(md, W)).toEqual([
    'Sonuç:\n\n<pre>┌─────────┬───────┐\n│ Test    │ Durum │\n├─────────┼───────┤\n│ /ekran  │ tamam │\n│ ! komut │ iyi   │\n└─────────┴───────┘</pre>\n\nBitti.',
  ])
})

test('a wide table or one with emoji becomes cards with the first column as title', () => {
  const md = '| Özellik | Durum |\n|---|---|\n| Soru aktarımı | ✅ Çalışıyor |\n| <Güven> | ⏳ Henüz `denemedin` |'
  expect(markdownToHtml(md, W)).toEqual(['<b>Soru aktarımı</b>\n└ Durum: ✅ Çalışıyor\n\n<b>&lt;Güven&gt;</b>\n└ Durum: ⏳ Henüz <code>denemedin</code>'])
  const wide = `| A | B |\n|---|---|\n| ${'x'.repeat(30)} | yy |`
  expect(markdownToHtml(wide, W)[0]).toBe(`<b>${'x'.repeat(30)}</b>\n└ B: yy`)
  const three = `| Ad | A | B |\n|---|---|---|\n| ${'y'.repeat(40)} | 1 |  |\n| z | 2 | 3 |`
  expect(markdownToHtml(three, W)[0]).toBe(`<b>${'y'.repeat(40)}</b>\n└ A: 1\n\n<b>z</b>\n├ A: 2\n└ B: 3`)
})

test('the table width option decides between box and cards', () => {
  const md = '| a | b |\n|---|---|\n| 1 | 2 |'
  expect(markdownToHtml(md, 36)[0]?.startsWith('<pre>')).toBe(true)
  expect(markdownToHtml(md, 5)[0]).toBe('<b>1</b>\n└ b: 2')
})

test('many card rows are packed into chunks of at most 4096', () => {
  const rows = Array.from({ length: 200 }, (_, i) => `| row ${String(i)} ${'r'.repeat(40)} | ${'v'.repeat(30)} |`).join('\n')
  const chunks = markdownToHtml(`| Name | Value |\n|---|---|\n${rows}`, W)
  expect(chunks.length).toBeGreaterThan(1)
  for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(4096)
})

test('missing cells, escaped pipes and a table glued to the text above are handled', () => {
  const md = 'Liste:\n| a | b | c |\n|---|---|---|\n| 1 \\| 2 | x |'
  expect(markdownToHtml(md, W)).toEqual(['Liste:\n\n<pre>┌───────┬───┬───┐\n│ a     │ b │ c │\n├───────┼───┼───┤\n│ 1 | 2 │ x │   │\n└───────┴───┴───┘</pre>'])
})

test('pipes without a separator line stay as text, tables in code blocks are untouched', () => {
  expect(markdownToHtml('a | b\n| c |', W)).toEqual(['a | b\n| c |'])
  expect(markdownToHtml('```\n| a |\n|---|\n```', W)).toEqual(['<pre>| a |\n|---|</pre>'])
})
