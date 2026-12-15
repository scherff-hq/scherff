import { expect, test } from 'bun:test'
import { t } from '@scherff/sdk/browser'
import type { Block, Message } from '@scherff/sdk/browser'
import { en, setUiLocale } from '@scherff/client'
import { BlockView } from '../../src/chat/Blocks'
import { BubbleContext } from '../../src/chat/bubble-context'
import { ChatHooksContext, noHooks } from '../../src/chat/hooks'
import type { ChatHooks } from '../../src/chat/hooks'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { act, flush, ulid } from './support'

const subagents = {
  now: 100_000,
  runningCount: 1,
  finishedCount: 1,
  running: [{ description: 'scan the repo', model: 'm', startedAt: 40_000, lastActivityAt: 90_000, tool: 'Grep' }],
  finished: [{ description: 'old job', startedAt: 0, lastActivityAt: 10_000 }],
}

const FIXTURES: Record<Block['type'], Block> = {
  markdown: { type: 'markdown', text: 'hello **world**' },
  code: { type: 'code', text: 'x = 1', lang: 'ts' },
  table: { type: 'table', header: ['a', 'b'], rows: [['1', '2']] },
  question: {
    type: 'question',
    askId: ulid(50),
    index: 0,
    question: 'Which one?',
    header: 'Pick',
    options: [{ label: 'A', description: 'first' }, { label: 'B' }],
    multiSelect: true,
    preview: 'preview text',
    selected: [1],
  },
  permission: { type: 'permission', permissionId: ulid(51), tool: 'Bash', description: 'run ls', preview: 'ls -la', state: 'open' },
  quote: { type: 'quote', text: 'a thought' },
  screen: { type: 'screen', text: 'prompt screen' },
  status: { type: 'status', calls: [{ id: 'c1', tool: 'Read', summary: 'a.ts', state: 'running' }] },
  file: { type: 'file', fileId: ulid(52), name: 'a.txt', size: 2048, mime: 'text/plain', caption: 'a caption' },
  notice: { type: 'notice', code: 'queued', params: { provider: 'Claude' } },
  context: { type: 'context', used: 50_000, limit: 200_000 },
  subagents: { type: 'subagents', snapshot: subagents, stopped: false },
  held: {
    type: 'held',
    entries: [
      { id: ulid(53), text: 'later one' },
      { id: ulid(54), text: 'later one' },
    ],
    stalled: false,
    provider: 'Claude',
    similar: [[0, 1]],
  },
}

const holder: Message = { id: ulid(60), conversationId: ulid(1), author: { kind: 'user' }, blocks: [], createdAt: 1 } as unknown as Message

function show(block: Block, locale: 'en' | 'tr' = 'en', hooks: Partial<ChatHooks> = {}) {
  setUiLocale(locale)
  const view = renderUi(
    sessionWrap(
      <ChatHooksContext.Provider value={{ ...noHooks, ...hooks }}>
        <BubbleContext.Provider value={{ own: false, locale, id: holder.id }}>
          <BlockView block={block} message={holder} />
        </BubbleContext.Provider>
      </ChatHooksContext.Provider>,
    ).element,
  )
  return view
}

for (const locale of ['en', 'tr'] as const) {
  for (const [type, block] of Object.entries(FIXTURES)) {
    test(`the ${type} block renders without throwing in ${locale}`, () => {
      const view = show(block, locale)
      expect(view.container.textContent.length).toBeGreaterThan(0)
    })
  }
}

test('the table fixture list covers every block type', () => {
  expect(Object.keys(FIXTURES).length).toBe(13)
})

test('a quote renders as a blockquote with its text as data', () => {
  const view = show({ type: 'quote', text: '<b>not html</b>\nsecond line' })
  expect(view.container.textContent).toBe('<b>not html</b>\nsecond line')
  expect(view.container.querySelector('b')).toBeNull()
})

test('a notice comes from the sdk catalog with its params', () => {
  const view = show({ type: 'notice', code: 'held_header', params: { count: 3 } }, 'tr')
  expect(view.container.textContent).toBe(t('tr', 'held_header', { count: 3 }))
})

test('a question shows the header, the question, the options and marks the selected one', () => {
  const view = show(FIXTURES.question)
  expect(view.container.textContent).toContain('Pick')
  expect(view.container.textContent).toContain('Which one?')
  const options = view.queryAllByTestId('option')
  expect(options.map((o) => o.getAttribute('data-state'))).toEqual(['off', 'on'])
  expect(options[0]?.textContent).toContain('first')
})

test('an answered question shows the answer line', () => {
  const view = show({ ...(FIXTURES.question as Extract<Block, { type: 'question' }>), answer: 'B' })
  expect(view.container.textContent).toContain(en['question.answered'].replace('{answer}', 'B'))
})

test('an open permission shows its state and a closed one shows the sdk note instead', () => {
  const open = show(FIXTURES.permission)
  expect(open.getByTestId('permission').getAttribute('data-state')).toBe('open')
  expect(open.getByTestId('pstate').textContent).toBe(en['permission.open'])
  open.unmount()
  const closed = show({ type: 'permission', permissionId: ulid(51), tool: 'Bash', description: 'd', preview: '', state: 'closed', note: 'queued' }, 'tr')
  expect(closed.queryAllByTestId('pstate')).toHaveLength(1)
  expect(closed.getByTestId('pstate').textContent).toBe(t('tr', 'queued'))
})

test('a decided permission shows the resolution exactly once, preferring the chosen option name', () => {
  const base = { type: 'permission' as const, permissionId: ulid(51), tool: 'Bash', description: 'd', preview: '', state: 'allowed' as const }
  const chosen = show({ ...base, options: [{ optionId: 'proceed_once', name: 'Allow once', kind: 'allow_once' }], chosen: 'Allow once', note: 'allowed' })
  expect(chosen.container.textContent).toContain('Allow once')
  expect(chosen.container.textContent).not.toContain(t('en', 'allowed'))
  expect(chosen.container.textContent).not.toContain(en['permission.allowed'])
  chosen.unmount()
  const noted = show({ ...base, note: 'allowed' })
  expect(noted.getByTestId('pstate').textContent).toBe(t('en', 'allowed'))
  expect(noted.container.textContent.match(/Allowed/g)).toHaveLength(1)
  noted.unmount()
  expect(show(base).getByTestId('pstate').textContent).toBe(en['permission.allowed'])
})

test('subagents list running and finished entries with sdk durations', () => {
  const view = show(FIXTURES.subagents)
  expect(view.container.textContent).toContain('scan the repo')
  expect(view.container.textContent).toContain('1 min')
  expect(view.container.textContent).toContain('old job')
  view.unmount()
  const stopped = show({ type: 'subagents', snapshot: subagents, stopped: true })
  expect(stopped.container.textContent).toContain(en['subagents.stopped'])
})

test('a subagent row lets the description and the detail shrink together instead of starving the detail', () => {
  const view = show(FIXTURES.subagents)
  const title = view.getByText('scan the repo')
  const detail = view.getByText(/Grep/)
  expect(getComputedStyle(title).flexShrink).toBe('1')
  expect(getComputedStyle(detail).flexShrink).toBe('1')
  expect(getComputedStyle(detail).flexGrow).not.toBe('1')
})

test('an empty subagents snapshot says there are none', () => {
  const empty = { now: 1, runningCount: 0, finishedCount: 0, running: [], finished: [] }
  expect(show({ type: 'subagents', snapshot: empty, stopped: false }).container.textContent).toContain(en['subagents.none'])
})

test('the context block draws a gauge from the sdk formatter', () => {
  const view = show(FIXTURES.context)
  expect(view.getByTestId('gauge-fill').getAttribute('data-percent')).toBe('25')
  expect(view.container.textContent).toContain('50k')
})

test('a context block without a limit shows no gauge and no NaN', () => {
  const view = show({ type: 'context', used: 5, limit: 0 })
  expect(view.queryByTestId('gauge')).toBeNull()
  expect(view.container.textContent).not.toContain('NaN')
})

test('held entries are numbered, similar pairs are flagged and a stalled queue says so', () => {
  const view = show({ ...(FIXTURES.held as Extract<Block, { type: 'held' }>), stalled: true })
  const rows = view.queryAllByTestId('held-row')
  expect(rows).toHaveLength(2)
  expect(rows.filter((row) => row.getAttribute('data-similar') === 'true')).toHaveLength(2)
  expect(view.container.textContent).toContain(t('en', 'held_similar', { a: 1, b: 2 }))
  expect(view.container.textContent).toContain(t('en', 'held_stalled', { count: 2 }))
})

test('status calls carry their state', () => {
  const view = show({
    type: 'status',
    calls: [
      { id: 'a', tool: 'Read', summary: 'x', state: 'done' },
      { id: 'b', tool: 'Bash', summary: 'y', state: 'error' },
    ],
  })
  expect(view.queryAllByTestId('call').map((call) => call.getAttribute('data-state'))).toEqual(['done', 'error'])
})

test('a file block saves the file through the host and shows size and caption', async () => {
  const opened: string[] = []
  const host = { download: (fileId: string, name: string) => (opened.push(`${fileId}:${name}`), Promise.resolve()) }
  const view = renderUi(
    sessionWrap(
      <BubbleContext.Provider value={{ own: false, locale: 'en', id: holder.id }}>
        <BlockView block={FIXTURES.file} message={holder} />
      </BubbleContext.Provider>,
      { host },
    ).element,
    { host },
  )
  expect(view.container.querySelector('a[href]')).toBeNull()
  expect(view.container.textContent).toContain('2.0 KB')
  expect(view.container.textContent).toContain('a caption')
  act(() => {
    view.getByRole('link').click()
  })
  await flush()
  expect(opened).toEqual([`${ulid(52)}:a.txt`])
})

test('the file name box and a call summary start from their content width so a bubble that sizes to its content keeps them in one piece', () => {
  const file = show(FIXTURES.file)
  expect(getComputedStyle(file.getByText('a.txt').parentElement as Element).flexBasis).not.toBe('0%')
  const calls = show(FIXTURES.status)
  expect(getComputedStyle(calls.getByText('a.ts') as Element).flexBasis).not.toBe('0%')
})

test('a file block that cannot be saved shows a warning toast', async () => {
  const toasts: string[] = []
  const host = { download: () => Promise.reject(new Error('gone')) }
  const view = renderUi(
    sessionWrap(
      <BubbleContext.Provider value={{ own: false, locale: 'en', id: holder.id }}>
        <BlockView block={FIXTURES.file} message={holder} />
      </BubbleContext.Provider>,
      { host, toast: (text) => void toasts.push(String(text)) },
    ).element,
    { host },
  )
  act(() => {
    view.getByRole('link').click()
  })
  await flush()
  expect(toasts).toEqual([en['download.failed']])
})

test('an image file renders a thumbnail that opens the viewer', async () => {
  const opened: string[] = []
  const view = show({ type: 'file', fileId: ulid(52), name: 'p.png', size: 5, mime: 'image/png' }, 'en', {
    openImage: (_message, block) => void opened.push(block.fileId),
  })
  await flush()
  const img = view.container.querySelector('img')
  expect(img?.getAttribute('src')).toBe(`http://127.0.0.1/api/files/${ulid(52)}`)
  act(() => {
    view.queryAllByLabelText('p.png')[0]?.click()
  })
  expect(opened).toEqual([ulid(52)])
})

test('a svg or html upload is never shown inline as an image', () => {
  const view = show({ type: 'file', fileId: ulid(52), name: 'x.svg', size: 5, mime: 'image/svg+xml' })
  expect(view.container.querySelector('img')).toBeNull()
})
