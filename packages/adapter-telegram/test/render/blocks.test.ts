import { expect, test } from 'bun:test'
import type { Block, Locale } from '@scherff/sdk'
import { ulid } from '@scherff/sdk/testing'
import { renderBlocks } from '../../src/render/blocks'
import type { RenderContext } from '../../src/render/blocks'

const ctx = (locale: Locale = 'tr'): RenderContext => ({ locale, tableWidth: 36, now: 1000 })
const html = (blocks: Block[], locale: Locale = 'tr'): string => renderBlocks(blocks, ctx(locale)).join('\n\n')

const question = (extra: Partial<Extract<Block, { type: 'question' }>> = {}): Block => ({
  type: 'question',
  askId: ulid(1),
  index: 0,
  question: 'Which option do you pick: A or B?',
  header: 'Pick one',
  options: [
    { label: 'A', description: 'Option A' },
    { label: 'B', description: 'Option B' },
  ],
  multiSelect: false,
  preview: '',
  selected: [],
  ...extra,
})

const permission = (extra: Partial<Extract<Block, { type: 'permission' }>> = {}): Block => ({
  type: 'permission',
  permissionId: ulid(2),
  tool: 'Bash',
  description: 'Create <file>',
  preview: '{ "command": "touch a.txt" }',
  state: 'open',
  ...extra,
})

test('an open permission shows tool, description and the escaped preview in <pre>', () => {
  expect(html([permission()])).toBe('🔐 İzin: Bash\nCreate &lt;file&gt;\n<pre>{ "command": "touch a.txt" }</pre>')
  expect(html([permission()], 'en')).toBe('🔐 Permission: Bash\nCreate &lt;file&gt;\n<pre>{ "command": "touch a.txt" }</pre>')
})

test('a decided permission gets its state line, a closed one its note', () => {
  expect(html([permission({ state: 'allowed' })])).toContain('\n\n✅ İzin verildi')
  expect(html([permission({ state: 'denied' })])).toContain('\n\n❌ Reddedildi')
  expect(html([permission({ state: 'closed', note: 'answered_in_terminal' })])).toContain('\n\n✅ Terminalde cevaplandı')
  expect(html([permission({ state: 'closed', note: 'session_ended' })])).toContain('\n\nBu oturum kapalı.')
  expect(html([permission({ state: 'closed', note: 'machine_gone' })])).toContain('Makine bağlantısı koptu')
})

test('a huge or escape heavy permission preview stays under 4096 after escaping', () => {
  const [part, ...rest] = renderBlocks([permission({ preview: '&<'.repeat(1500), description: 'd'.repeat(5000) })], ctx())
  expect(rest).toEqual([])
  expect(part?.length ?? 0).toBeLessThanOrEqual(4096)
  expect(part).toContain('</pre>')
})

test('a question card has header, question and described options', () => {
  expect(html([question()])).toBe('<b>Pick one</b>\n❓ Which option do you pick: A or B?\n• <b>A</b>: Option A\n• <b>B</b>: Option B')
})

test('options without a description are not listed, the preview goes in <pre>', () => {
  expect(html([question({ header: undefined, options: [{ label: 'A' }, { label: 'B' }], preview: 'x < y' })])).toBe(
    '❓ Which option do you pick: A or B?\n<pre>x &lt; y</pre>',
  )
})

test('an answered question gets the answer line', () => {
  expect(html([question({ answer: 'B & C' })])).toEndWith('\n\n→ <b>B &amp; C</b>')
})

test('question text is escaped', () => {
  expect(html([question({ question: '<script>', header: '<b>', options: [{ label: 'x<', description: '&' }] })])).toBe(
    '<b>&lt;b&gt;</b>\n❓ &lt;script&gt;\n• <b>x&lt;</b>: &amp;',
  )
})

test('markdown, code, table, screen and notice blocks render', () => {
  expect(html([{ type: 'markdown', text: 'a **b**' }])).toBe('a <b>b</b>')
  expect(html([{ type: 'code', text: 'x < y', lang: 'ts' }])).toBe('<pre>x &lt; y</pre>')
  expect(html([{ type: 'table', header: ['A', 'B'], rows: [['1', '2']] }])).toBe('<pre>┌───┬───┐\n│ A │ B │\n├───┼───┤\n│ 1 │ 2 │\n└───┴───┘</pre>')
  expect(html([{ type: 'notice', code: 'queued', params: { provider: 'Claude' } }])).toBe('📥 Sıraya alındı; Claude çalışırken okuyacak')
  expect(html([{ type: 'notice', code: 'queued', params: { provider: 'Claude' } }], 'en')).toBe('📥 Queued; Claude will read it while working')
})

test('a notice with a missing param keeps the name literally and params are escaped', () => {
  expect(html([{ type: 'notice', code: 'held_sent', params: {} }], 'en')).toBe('📤 The {count} waiting messages were sent as one message')
  expect(html([{ type: 'notice', code: 'file_saved', params: { path: '<x>' } }], 'en')).toContain('&lt;x&gt;')
})

test('script tags are escaped in every block that carries text', () => {
  const evil = '<script>alert(1)</script>'
  const blocks: Block[] = [
    { type: 'markdown', text: evil },
    { type: 'code', text: evil },
    { type: 'screen', text: evil },
    { type: 'table', header: [evil], rows: [[evil]] },
    { type: 'status', calls: [{ id: 'c', tool: evil, summary: evil, state: 'running' }] },
    { type: 'held', entries: [{ id: ulid(3), text: evil }], stalled: false, provider: 'Claude', similar: [] },
    permission({ tool: evil, description: evil, preview: evil }),
    question({ question: evil, header: evil, options: [{ label: evil, description: evil }], preview: evil, answer: evil }),
    {
      type: 'subagents',
      stopped: false,
      snapshot: {
        now: 10,
        runningCount: 1,
        finishedCount: 1,
        running: [{ description: evil, model: evil, tool: evil, startedAt: 0, lastActivityAt: 0 }],
        finished: [{ description: evil, startedAt: 0, lastActivityAt: 0 }],
      },
    },
  ]
  for (const block of blocks) expect(html([block])).not.toContain('<script')
})

test('the screen drops rule lines and tmux hints, squeezes wide gaps, escapes and keeps the bottom of a long screen', () => {
  const screen = (text: string): string => html([{ type: 'screen', text }])
  expect(screen('\n\n a <b>  \n\n')).toBe('<pre> a &lt;b&gt;</pre>')
  expect(screen('────────\n❯ 1. A                     ┌──┐\n   tmux focus-events off · add x\n ───  ──')).toBe('<pre>❯ 1. A ┌──┐</pre>')
  expect(screen('   \n')).toBe('(ekran boş)')
  const long = Array.from({ length: 100 }, (_, i) => String(i).padEnd(60, 'x')).join('\n')
  const rendered = screen(long)
  expect(rendered.length).toBeLessThan(3600)
  expect(rendered).toContain('99xx')
  expect(rendered).not.toContain('\n0xx')
})

const call = (id: string, tool = 'Read', summary = '/a.ts', state: 'running' | 'done' | 'error' = 'running') => ({ id, tool, summary, state })

test('the status card keeps the last 15 calls with their marks', () => {
  const calls = Array.from({ length: 20 }, (_, i) => call(`c${String(i)}`, 'Read', `/f${String(i)}`, i === 19 ? 'done' : 'running'))
  const lines = html([{ type: 'status', calls }]).split('\n')
  expect(lines.length).toBe(15)
  expect(lines[0]).toBe('⏳ Read /f5')
  expect(lines[14]).toBe('✓ Read /f19')
})

test('status lines for bash, repeated tool names, errors and escaping', () => {
  expect(html([{ type: 'status', calls: [call('a', 'Bash', '$ a < b'), call('b', 'Foo', 'Foo'), call('c', 'Bash', '$ x', 'error')] }])).toBe(
    '⏳ $ a &lt; b\n⏳ Foo\n❌ $ x',
  )
})

test('the context line warns from 80 percent and survives a zero limit', () => {
  expect(html([{ type: 'context', used: 1000, limit: 2000 }], 'en')).toBe('🧠 context 1.0k / 2.0k (50%)')
  expect(html([{ type: 'context', used: 1800, limit: 2000 }], 'en')).toStartWith('⚠️ ')
  expect(html([{ type: 'context', used: 5, limit: 0 }], 'en')).toBe('🧠 5')
})

test('a file block has no text of its own', () => {
  expect(renderBlocks([{ type: 'file', fileId: ulid(4), name: 'a.txt', size: 1, mime: 'text/plain', caption: 'cap' }], ctx())).toEqual([])
})

const entry = (description: string, over: Partial<{ model: string; tool: string; startedAt: number; lastActivityAt: number }> = {}) => ({
  description,
  startedAt: 0,
  lastActivityAt: 0,
  ...over,
})

const agents = (snapshot: Extract<Block, { type: 'subagents' }>['snapshot'], stopped = false): Block => ({ type: 'subagents', snapshot, stopped })

test('lists running agents with model, age, idle time and last tool, then the finished ones', () => {
  const snapshot = {
    now: 400_000,
    runningCount: 2,
    finishedCount: 3,
    running: [
      entry('Sweep <loops>', { model: 'claude-opus-5', startedAt: 40_000, lastActivityAt: 388_000, tool: 'Edit' }),
      entry('Check docs', { startedAt: 390_000, lastActivityAt: 399_000 }),
    ],
    finished: [entry('Old one'), entry('Older')],
  }
  expect(html([agents(snapshot)])).toBe(
    '🤖 2 çalışıyor · 3 bitti\n├ Sweep &lt;loops&gt; · claude-opus-5 · 6 dk · son hareket 12 sn önce (Edit)\n├ Check docs · 10 sn · son hareket 1 sn önce\n└ bitenler: Old one, Older +1',
  )
  expect(html([agents(snapshot)], 'en')).toBe(
    '🤖 2 running · 3 finished\n├ Sweep &lt;loops&gt; · claude-opus-5 · 6 min · last activity 12 s ago (Edit)\n├ Check docs · 10 s · last activity 1 s ago\n└ finished: Old one, Older +1',
  )
})

test('the tree ends on the last running row when nothing finished', () => {
  const snapshot = { now: 10_000, runningCount: 1, finishedCount: 0, running: [entry('Solo')], finished: [] }
  expect(html([agents(snapshot)])).toBe('🤖 1 çalışıyor\n└ Solo · 10 sn · son hareket 10 sn önce')
})

test('an idle session shows unfinished agents as stopped', () => {
  const snapshot = { now: 10_000, runningCount: 1, finishedCount: 0, running: [entry('Hayalet', { lastActivityAt: 4_000 })], finished: [] }
  expect(html([agents(snapshot, true)])).toBe('🤖 1 yarıda kalmış\n└ Hayalet · 10 sn · yarıda kalmış, son hareket 6 sn önce')
})

test('a session without agents says so in one line', () => {
  expect(html([agents({ now: 0, runningCount: 0, finishedCount: 0, running: [], finished: [] })])).toBe('🤖 Bu oturumda ajan yok')
})

const held = (texts: string[], extra: Partial<Extract<Block, { type: 'held' }>> = {}): Block => ({
  type: 'held',
  entries: texts.map((text, i) => ({ id: ulid(10 + i), text })),
  stalled: false,
  provider: 'Claude',
  similar: [],
  ...extra,
})

test('the held card numbers its entries under the header', () => {
  expect(html([held(['first', '<abc…'])])).toBe('📝 Sırada 2 mesaj var; Claude bitirince tek mesaj olarak gidecek\n1. first\n2. &lt;abc…')
})

test('the held card shows the stalled header and similar warnings with one based numbers', () => {
  const rendered = html([held(['a one', 'b', 'a one'], { stalled: true, similar: [[0, 2]] })])
  expect(rendered.split('\n')[0]).toContain('bağlam dolduğu için tur yarıda kaldı')
  expect(rendered).toEndWith('\n⚠️ 1. ve 3. mesaj aynı görünüyor')
})

test('a decided permission shows the name of the option that was chosen', () => {
  const chosen = permission({ state: 'allowed', options: [{ optionId: 'proceed_once', name: 'Allow once', kind: 'allow_once' }], chosen: 'Allow once' })
  expect(html([chosen], 'en')).toContain('✅')
  expect(html([chosen], 'en')).toContain('→ <b>Allow once</b>')
})

test('a quote is a blockquote with escaped text and splits like other long text', () => {
  expect(html([{ type: 'quote', text: 'a <b> thought' }])).toBe('<blockquote>a &lt;b&gt; thought</blockquote>')
  const long = renderBlocks([{ type: 'quote', text: `${'word '.repeat(2000)}end` }], ctx())
  expect(long.length).toBeGreaterThan(1)
  for (const part of long) {
    expect(part.length).toBeLessThanOrEqual(4096)
    expect(part.startsWith('<blockquote>')).toBe(true)
    expect(part.endsWith('</blockquote>')).toBe(true)
  }
})
