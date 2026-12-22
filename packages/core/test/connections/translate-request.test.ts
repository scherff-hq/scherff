import { describe, expect, test } from 'bun:test'
import { TranslateError, estimateTokens, toChatRequest } from '../../src/connections/translate/request'
import { SignatureStore } from '../../src/connections/translate/signatures'

const options = { tokenField: 'max_tokens' } as const
const user = (content: unknown): unknown => ({ role: 'user', content })
const chat = (extra: Record<string, unknown>): Record<string, unknown> => toChatRequest({ model: 'm', messages: [user('hi')], ...extra }, options)
const messagesOf = (...messages: unknown[]): unknown => toChatRequest({ model: 'm', messages }, options).messages

const base = { model: 'm', messages: [{ role: 'user', content: 'hi' }] }
const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
const pngPart = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
const hidden = '[document not shown: this connection cannot read documents]'
const read = { name: 'Read', description: 'reads', input_schema: { $schema: 'x', type: 'object', properties: { $schema: { type: 'string' } } } }
const readFunction = {
  type: 'function',
  function: { name: 'Read', description: 'reads', parameters: { type: 'object', properties: { $schema: { type: 'string' } } } },
}

describe('messages request to chat completions', () => {
  test('a body that is not a Messages request is refused', () => {
    const bad = [null, 'x', [], {}, { model: 'm' }, { messages: [] }, { model: 'm', messages: [1] }, { model: 'm', messages: [{ role: 'tool', content: 'x' }] }]
    for (const body of [...bad, { model: 'm', messages: [{ role: 'user', content: 5 }] }]) expect(() => toChatRequest(body, options)).toThrow(TranslateError)
  })

  test('the system text comes first and a later system message becomes a user message in place', () => {
    const body = {
      model: 'm',
      system: [
        { type: 'text', text: 'one', cache_control: { type: 'ephemeral' } },
        { type: 'text', text: 'two' },
      ],
      messages: [user('a'), { role: 'system', content: 'note' }, user('b')],
    }
    expect(toChatRequest(body, options).messages).toEqual([
      { role: 'system', content: 'one\n\ntwo' },
      { role: 'user', content: 'a' },
      { role: 'user', content: 'note' },
      { role: 'user', content: 'b' },
    ])
    expect(chat({ system: 'plain' }).messages).toEqual([{ role: 'system', content: 'plain' }, ...base.messages])
  })

  test('fields the other side does not know are dropped', () => {
    expect(chat({ metadata: {}, thinking: {}, output_config: {}, context_management: {}, cache_control: {}, top_k: 3 })).toEqual(base)
  })

  test('assistant text and tool calls are joined, thinking is dropped and an empty message is skipped', () => {
    expect(
      messagesOf(
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 't', signature: 's' },
            { type: 'text', text: 'a' },
            { type: 'text', text: 'b' },
            { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { path: 'x' } },
          ],
        },
        { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'd' }] },
        { role: 'assistant', content: 'done' },
      ),
    ).toEqual([
      { role: 'assistant', content: 'a\n\nb', tool_calls: [{ id: 'toolu_1', type: 'function', function: { name: 'Read', arguments: '{"path":"x"}' } }] },
      { role: 'assistant', content: 'done' },
    ])
  })

  test('tool results come first in order and the rest follows as one user message with their images', () => {
    expect(
      messagesOf(
        user([
          { type: 'text', text: 'see' },
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' },
          { type: 'tool_result', tool_use_id: 'toolu_2', is_error: true, content: [{ type: 'text', text: 'no' }, png] },
          { type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } },
          { type: 'tool_result', tool_use_id: 'toolu_3' },
        ]),
      ),
    ).toEqual([
      { role: 'tool', tool_call_id: 'toolu_1', content: 'ok' },
      { role: 'tool', tool_call_id: 'toolu_2', content: 'Error: no' },
      { role: 'tool', tool_call_id: 'toolu_3', content: '' },
      { role: 'user', content: [pngPart, { type: 'text', text: 'see' }, { type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] },
    ])
  })

  test('a document becomes a note that it cannot be read', () => {
    const document = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AAAA' } }
    expect(messagesOf(user([{ type: 'tool_result', tool_use_id: 't', content: [document] }, document]))).toEqual([
      { role: 'tool', tool_call_id: 't', content: hidden },
      { role: 'user', content: hidden },
    ])
  })

  test('only tools with a schema are sent and the schema root loses its $schema', () => {
    expect(chat({ tools: [read, { type: 'web_search_20250305', name: 'web_search' }] })).toEqual({ ...base, tools: [readFunction] })
  })

  test('the tool choice is translated', () => {
    const cases: [unknown, unknown][] = [
      [{ type: 'auto' }, 'auto'],
      [{ type: 'any' }, 'required'],
      [
        { type: 'tool', name: 'Read' },
        { type: 'function', function: { name: 'Read' } },
      ],
      [{ type: 'none' }, 'none'],
    ]
    for (const [given, expected] of cases)
      expect(chat({ tools: [read], tool_choice: given })).toEqual({ ...base, tools: [readFunction], tool_choice: expected })
    expect(chat({ tools: [read], tool_choice: { type: 'auto', disable_parallel_tool_use: true } })).toEqual({
      ...base,
      tools: [readFunction],
      tool_choice: 'auto',
      parallel_tool_calls: false,
    })
  })

  test('a choice that names a tool that is not sent is left out', () => {
    const tools = [read, { type: 'web_search_20250305', name: 'web_search' }]
    const tool_choice = { type: 'tool', name: 'web_search', disable_parallel_tool_use: true }
    expect(chat({ tools, tool_choice })).toEqual({ ...base, tools: [readFunction], parallel_tool_calls: false })
  })

  test('without tools neither the choice nor the parallel flag is sent', () => {
    const tool_choice = { type: 'any', disable_parallel_tool_use: true }
    expect(chat({ tool_choice })).toEqual(base)
    expect(chat({ tool_choice, tools: [{ type: 'web_search_20250305', name: 'web_search' }] })).toEqual(base)
  })

  test('limits, sampling, stop words and streaming are passed on', () => {
    const body = { ...base, max_tokens: 7, temperature: 0.5, top_p: 0.9, stop_sequences: ['END'], stream: true }
    const expected = { ...base, temperature: 0.5, top_p: 0.9, stop: ['END'], stream: true, stream_options: { include_usage: true } }
    expect(toChatRequest(body, options)).toEqual({ ...expected, max_tokens: 7 })
    expect(toChatRequest(body, { tokenField: 'max_completion_tokens' })).toEqual({ ...expected, max_completion_tokens: 7 })
  })

  const use = (id: string): unknown => ({ type: 'tool_use', id, name: 'Read', input: {} })
  const result = (id: string): unknown => ({ type: 'tool_result', tool_use_id: id, content: id })
  const call = (id: string): Record<string, unknown> => ({ id, type: 'function', function: { name: 'Read', arguments: '{}' } })
  const history = { model: 'm', messages: [{ role: 'assistant', content: [use('a'), use('b')] }, user([result('a'), result('b')])] }
  const answered = (first: unknown, second: unknown): unknown => [
    { role: 'assistant', content: null, tool_calls: [first, second] },
    { role: 'tool', tool_call_id: 'a', content: 'a' },
    { role: 'tool', tool_call_id: 'b', content: 'b' },
  ]
  const signed = (id: string, signature: string): unknown => ({ ...call(id), extra_content: { google: { thought_signature: signature } } })

  test('a stored signature goes back on its own call', () => {
    const signatures = new SignatureStore()
    signatures.set('a', 'sig-a')
    expect(toChatRequest(history, { ...options, signatures }).messages).toEqual(answered(signed('a', 'sig-a'), call('b')))
    const second = new SignatureStore()
    second.set('b', 'sig-b')
    expect(toChatRequest(history, { ...options, signatures: second }).messages).toEqual(answered(call('a'), signed('b', 'sig-b')))
  })

  test('with no stored signature the first call alone gets the skip value', () => {
    expect(toChatRequest(history, { ...options, signatures: new SignatureStore() }).messages).toEqual(
      answered(signed('a', 'skip_thought_signature_validator'), call('b')),
    )
    expect(toChatRequest(history, options).messages).toEqual(answered(call('a'), call('b')))
  })

  test('the signature store drops the oldest entry and holds 5000 by default', () => {
    const small = new SignatureStore(2)
    for (const id of ['1', '2', '3']) small.set(id, `s${id}`)
    expect(['1', '2', '3'].map((id) => small.get(id))).toEqual([undefined, 's2', 's3'])
    const full = new SignatureStore()
    for (let i = 0; i <= 5000; i++) full.set(String(i), 's')
    expect([full.get('0'), full.get('1'), full.get('5000')]).toEqual([undefined, 's', 's'])
  })

  test('tokens are estimated from the JSON text of system, messages and tools', () => {
    const body = { model: 'ignored', system: 'ab', messages: [], tools: [] }
    expect(estimateTokens(body)).toBe(2)
    expect(estimateTokens({ messages: ['abcde'] })).toBe(3)
    expect(estimateTokens(null)).toBe(0)
  })
})
