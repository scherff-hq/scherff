import { describe, expect, test } from 'bun:test'
import { TranslateError } from '../../src/connections/translate/request'
import { toErrorBody, toMessage } from '../../src/connections/translate/response'
import { SignatureStore } from '../../src/connections/translate/signatures'

function counter(): () => string {
  let n = 0
  return () => String(++n)
}

const zero = { input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 }
const envelope = { type: 'message', role: 'assistant', model: 'mine', stop_sequence: null }
const completion = (message: unknown, finish: string, usage?: unknown): unknown => ({
  id: 'x',
  model: 'theirs',
  choices: [{ index: 0, message, finish_reason: finish }],
  ...(usage === undefined ? {} : { usage }),
})
const toolCall = (args: string, signature?: string): unknown => ({
  id: 'call_1',
  type: 'function',
  function: { name: 'Read', arguments: args },
  ...(signature === undefined ? {} : { extra_content: { google: { thought_signature: signature } } }),
})

describe('chat completion to message', () => {
  test('text and usage are translated under the asked model name', () => {
    const usage = { prompt_tokens: 10, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 6 } }
    const body = completion({ role: 'assistant', content: 'hi', reasoning_content: 'secret' }, 'stop', usage)
    expect(toMessage(body, { model: 'mine', newId: counter() })).toEqual({
      ...envelope,
      id: 'msg_1',
      content: [{ type: 'text', text: 'hi' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 4, cache_read_input_tokens: 6, output_tokens: 4 },
    })
  })

  test('tool calls get new ids, keep their signature under them and set the stop reason', () => {
    const signatures = new SignatureStore()
    const body = completion({ content: null, tool_calls: [toolCall('{"a":1}', 'sig'), toolCall('')] }, 'stop')
    expect(toMessage(body, { model: 'mine', signatures, newId: counter() })).toEqual({
      ...envelope,
      id: 'msg_1',
      content: [
        { type: 'tool_use', id: 'toolu_2', name: 'Read', input: { a: 1 } },
        { type: 'tool_use', id: 'toolu_3', name: 'Read', input: {} },
      ],
      stop_reason: 'tool_use',
      usage: zero,
    })
    expect([signatures.get('toolu_2'), signatures.get('toolu_3'), signatures.get('call_1')]).toEqual(['sig', undefined, undefined])
  })

  test('the other finish reasons map to stop reasons', () => {
    const cases = [
      ['length', 'max_tokens'],
      ['content_filter', 'refusal'],
      ['stop', 'end_turn'],
      ['other', 'end_turn'],
    ] as const
    for (const [finish, reason] of cases)
      expect(toMessage(completion({ content: '' }, finish), { model: 'mine', newId: counter() })).toEqual({
        ...envelope,
        id: 'msg_1',
        content: [],
        stop_reason: reason,
        usage: zero,
      })
  })

  test('a call cut off by the length limit is dropped and complete calls are kept', () => {
    const cut = [toolCall('{"a":1}'), toolCall('{"a":'), { function: { arguments: '{' } }]
    expect(toMessage(completion({ content: 'so', tool_calls: cut }, 'length'), { model: 'mine', newId: counter() })).toEqual({
      ...envelope,
      id: 'msg_1',
      content: [
        { type: 'text', text: 'so' },
        { type: 'tool_use', id: 'toolu_2', name: 'Read', input: { a: 1 } },
      ],
      stop_reason: 'max_tokens',
      usage: zero,
    })
  })

  test('an answer that is not a chat completion or has broken tool arguments is refused', () => {
    const bad = [
      null,
      'x',
      {},
      { choices: [] },
      { error: { message: 'no' } },
      completion({ tool_calls: [toolCall('{"a":')] }, 'stop'),
      completion({ tool_calls: [{}] }, 'stop'),
    ]
    for (const body of bad) expect(() => toMessage(body, { model: 'mine', newId: counter() })).toThrow(TranslateError)
  })
})

describe('service errors', () => {
  const error = (status: number, type: string, message: string): unknown => ({ status, body: { type: 'error', error: { type, message } } })

  test('each status has its error type', () => {
    const cases: [number, string][] = [
      [400, 'invalid_request_error'],
      [413, 'request_too_large'],
      [422, 'invalid_request_error'],
      [401, 'authentication_error'],
      [402, 'billing_error'],
      [403, 'permission_error'],
      [404, 'not_found_error'],
      [429, 'rate_limit_error'],
      [503, 'overloaded_error'],
      [529, 'overloaded_error'],
      [500, 'api_error'],
      [418, 'api_error'],
    ]
    for (const [status, type] of cases) expect(toErrorBody(status, '{"error":{"message":"why"}}')).toEqual(error(status, type, 'why') as never)
  })

  test('the message is found in the shapes services use', () => {
    for (const body of ['[{"error":{"message":"why"}}]', '{"error":"why"}', '{"message":"why"}', 'why'])
      expect(toErrorBody(500, body)).toEqual(error(500, 'api_error', 'why') as never)
    expect(toErrorBody(500, '')).toEqual(error(500, 'api_error', 'the model service answered with status 500') as never)
  })

  test('key-like strings are masked and the message is cut to 500 characters', () => {
    const body = 'bad sk-abcdefgh12345 AIzaSyA1234567890abcdefg Bearer abc.def ?key=zzz123'
    expect(toErrorBody(401, body)).toEqual(error(401, 'authentication_error', 'bad sk-*** AIza*** Bearer *** ?key=***') as never)
    expect(toErrorBody(500, 'a'.repeat(600))).toEqual(error(500, 'api_error', 'a'.repeat(500)) as never)
  })

  test('the context overflow of llama.cpp is a too long prompt', () => {
    for (const message of [
      'the request exceeds the available context size',
      'request (9 tokens) exceeds the available context size (8 tokens), try increasing it',
    ])
      expect(toErrorBody(400, JSON.stringify({ error: { message } }))).toEqual(error(400, 'invalid_request_error', `prompt is too long: ${message}`) as never)
    const typed = JSON.stringify({ error: { code: 400, message: 'too big', type: 'exceed_context_size_error' } })
    expect(toErrorBody(500, typed)).toEqual(error(400, 'invalid_request_error', 'prompt is too long: too big') as never)
  })

  test('a too long prompt is reported the way Claude Code understands', () => {
    const openai = "This model's maximum context length is 8192 tokens."
    const gemini = 'The input token count (9) exceeds the maximum number of tokens allowed (8).'
    const local = 'input token limit reached'
    for (const message of [openai, gemini, local])
      expect(toErrorBody(413, JSON.stringify({ error: { message } }))).toEqual(error(400, 'invalid_request_error', `prompt is too long: ${message}`) as never)
    expect(toErrorBody(500, '{"error":{"code":"context_length_exceeded","message":"big"}}')).toEqual(
      error(400, 'invalid_request_error', 'prompt is too long: big') as never,
    )
    expect(toErrorBody(429, JSON.stringify({ error: { message: local } }))).toEqual(error(429, 'rate_limit_error', local) as never)
  })
})

describe('the key of the connection', () => {
  test('is masked in the message before it is cut', () => {
    const answer = toErrorBody(500, JSON.stringify({ error: { message: `${'x'.repeat(495)}plain-secret-value and plain-secret-value` } }), 'plain-secret-value')
    expect(answer.body.error.message).toBe(`${'x'.repeat(495)}*** a`)
  })
})
