import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastExchange, parseTranscriptLine, toolSummary } from '../src/index'

const fx = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8').trim()

const userLine = (over: Record<string, unknown>) =>
  JSON.stringify({ type: 'user', isSidechain: false, message: { role: 'user', content: 'hello there' }, origin: { kind: 'human' }, ...over })

const thinkLine = (thinking: string, display?: string) =>
  JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    thinkingDisplay: display,
    message: { role: 'assistant', content: [{ type: 'thinking', thinking, signature: 's' }] },
  })

describe('parseTranscriptLine', () => {
  test('parses assistant text', () => {
    expect(parseTranscriptLine(fx('assistant-text.jsonl'))).toEqual([{ kind: 'text', text: 'Héllo **wörld** and `x < 1`' }])
  })

  test('parses tool_use and tool_result pair with the same id', () => {
    const names = new Map<string, string>()
    expect(parseTranscriptLine(fx('assistant-multi.jsonl'), names)).toEqual([
      { kind: 'text', text: 'Running it' },
      { kind: 'tool_call', id: 'toolu_01', tool: 'Bash', summary: '$ ls -la' },
    ])
    expect(parseTranscriptLine(fx('tool-result-str.jsonl'), names)).toEqual([
      { kind: 'tool_result', id: 'toolu_01', tool: 'Bash', output: 'file1\nfile2', isError: false },
    ])
  })

  test('tool_result array content, image placeholder, unknown tool', () => {
    expect(parseTranscriptLine(fx('tool-result-err.jsonl'))).toEqual([
      { kind: 'tool_result', id: 'toolu_02', tool: 'tool', output: 'boom\n[image]', isError: true },
    ])
  })

  test('ignores thinking, plain user prompts and system lines', () => {
    expect(parseTranscriptLine(fx('thinking-only.jsonl'))).toEqual([])
    expect(parseTranscriptLine(fx('user-prompt.jsonl'))).toEqual([])
    expect(parseTranscriptLine(fx('user-prompt-blocks.jsonl'))).toEqual([])
    expect(parseTranscriptLine(fx('system-line.jsonl'))).toEqual([])
  })

  test('malformed line gives no events', () => {
    expect(parseTranscriptLine('{not json')).toEqual([])
    expect(parseTranscriptLine('')).toEqual([])
    expect(parseTranscriptLine('null')).toEqual([])
    expect(parseTranscriptLine('[1]')).toEqual([])
    expect(parseTranscriptLine('{"type":"assistant"}')).toEqual([])
  })

  test('sidechain lines are ignored', () => {
    expect(parseTranscriptLine(fx('sidechain.jsonl'))).toEqual([])
  })

  test('terminal prompts become prompt events and count their images', () => {
    expect(parseTranscriptLine(userLine({}))).toEqual([{ kind: 'prompt', text: 'hello there' }])
    const blocks = [{ type: 'text', text: ' a ' }, { type: 'image' }, { type: 'text', text: 'b' }]
    expect(parseTranscriptLine(userLine({ message: { role: 'user', content: blocks } }))).toEqual([{ kind: 'prompt', text: 'a \nb', images: 1 }])
  })

  test('meta, sidechain, command, channel and non-human user lines are not prompts', () => {
    const content = (text: string) => ({ message: { role: 'user', content: text } })
    expect(parseTranscriptLine(userLine({ isSidechain: true }))).toEqual([])
    expect(parseTranscriptLine(userLine({ isMeta: true }))).toEqual([])
    expect(parseTranscriptLine(userLine({ origin: { kind: 'peer' } }))).toEqual([])
    expect(parseTranscriptLine(userLine({ origin: { kind: 'task-notification' } }))).toEqual([])
    expect(parseTranscriptLine(userLine({ origin: undefined }))).toEqual([])
    expect(parseTranscriptLine(userLine(content('<command-name>/clear</command-name>')))).toEqual([])
    expect(parseTranscriptLine(userLine(content('<local-command-stdout>x</local-command-stdout>')))).toEqual([])
    expect(parseTranscriptLine(userLine(content('<channel source="scherff">\nhi\n</channel>')))).toEqual([])
    expect(
      parseTranscriptLine(userLine(content('<channel source="scherff" delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul">\nhi\n</channel>'))),
    ).toEqual([])
    expect(
      parseTranscriptLine(userLine(content('<channel delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul" source="scherff">\nhi\n</channel>'))),
    ).toEqual([])
    expect(parseTranscriptLine(userLine(content('   ')))).toEqual([])
  })

  test('visible thinking updates are mirrored as text, hidden or other thinking is not', () => {
    expect(parseTranscriptLine(thinkLine('Quick check, verifying now.', 'updates'))).toEqual([{ kind: 'text', text: 'Quick check, verifying now.' }])
    expect(parseTranscriptLine(thinkLine('', 'updates'))).toEqual([])
    expect(parseTranscriptLine(thinkLine('raw reasoning', 'summarized'))).toEqual([])
    expect(parseTranscriptLine(thinkLine('raw reasoning'))).toEqual([])
  })

  test('a prompt too long API error becomes a too_long event next to its text', () => {
    const error = (text: string, uuid: string) =>
      JSON.stringify({
        type: 'assistant',
        uuid,
        isApiErrorMessage: true,
        error: 'invalid_request',
        message: { role: 'assistant', content: [{ type: 'text', text }] },
      })
    expect(parseTranscriptLine(error('Prompt is too long', 'u9'))).toEqual([
      { kind: 'text', text: 'Prompt is too long' },
      { kind: 'too_long', id: 'u9' },
    ])
    expect(parseTranscriptLine(error('Bad request', 'u8')).some((e) => e.kind === 'too_long')).toBe(false)
  })

  test('a usage limit API error becomes a limit event keyed by its uuid', () => {
    const line = JSON.stringify({
      type: 'assistant',
      uuid: 'u7',
      isApiErrorMessage: true,
      apiError: 'usage_limit_reached',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Limit reached' }] },
    })
    expect(parseTranscriptLine(line)).toEqual([
      { kind: 'text', text: 'Limit reached' },
      { kind: 'limit', id: 'u7' },
    ])
  })
})

describe('toolSummary', () => {
  test('summarises known tools and falls back to the name', () => {
    expect(toolSummary('Bash', { command: 'echo hi\nsecond' })).toBe('$ echo hi')
    expect(toolSummary('Bash', { command: 'x'.repeat(300) })).toBe(`$ ${'x'.repeat(120)}`)
    expect(toolSummary('Edit', { file_path: '/a/b.ts' })).toBe('/a/b.ts')
    expect(toolSummary('Write', { file_path: '/a/c.ts' })).toBe('/a/c.ts')
    expect(toolSummary('Read', { file_path: '/a/d.ts' })).toBe('/a/d.ts')
    expect(toolSummary('Grep', { pattern: 'foo.*' })).toBe('foo.*')
    expect(toolSummary('Glob', { pattern: '**/*.ts' })).toBe('**/*.ts')
    expect(toolSummary('WebFetch', { url: 'u' })).toBe('WebFetch')
    expect(toolSummary('Bash', null)).toBe('Bash')
  })
})

describe('lastExchange', () => {
  test('extends the tail once when the prompt is further back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sh-ex-'))
    try {
      const path = join(dir, 't.jsonl')
      const pad = `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'y'.repeat(200) }] } })}\n`
      const prompt = JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'far prompt' } })
      const reply = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'near reply' }] } })
      writeFileSync(path, `${prompt}\n${pad.repeat(10)}${reply}\n`)
      expect(lastExchange(path, 1000)).toEqual({ prompt: 'far prompt', reply: 'near reply' })
      expect(lastExchange(path, 300)).toEqual({ reply: 'near reply' })
      expect(lastExchange(join(dir, 'missing.jsonl'))).toEqual({})
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('unwraps channel prompts and skips compact summaries and sidechains', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sh-ex-'))
    try {
      const path = join(dir, 't.jsonl')
      const lines = [
        { type: 'user', origin: { kind: 'channel' }, message: { role: 'user', content: '<channel source="x">\nhi from channel\n</channel>' } },
        { type: 'user', isCompactSummary: true, origin: { kind: 'human' }, message: { role: 'user', content: 'summary' } },
        { type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [{ type: 'text', text: 'side' }] } },
      ]
      writeFileSync(path, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`)
      expect(lastExchange(path)).toEqual({ prompt: 'hi from channel' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('unwraps channel prompts that carry the delivered attributes in either order', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sh-ex-'))
    try {
      const path = join(dir, 't.jsonl')
      for (const tag of [
        '<channel source="scherff" delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul">',
        '<channel delivered="2026-12-15T18:06:12+03:00" tz="Europe/Istanbul" source="scherff">',
      ]) {
        const line = { type: 'user', origin: { kind: 'channel' }, message: { role: 'user', content: `${tag}\nhi there\n</channel>` } }
        writeFileSync(path, `${JSON.stringify(line)}\n`)
        expect(lastExchange(path)).toEqual({ prompt: 'hi there' })
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
