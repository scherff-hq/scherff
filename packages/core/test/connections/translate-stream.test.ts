import { MODEL_BODY_MAX_BYTES } from '@scherff/protocol'
import { describe, expect, test } from 'bun:test'
import { SignatureStore } from '../../src/connections/translate/signatures'
import { toMessageStream } from '../../src/connections/translate/stream'

interface Event {
  event: string
  data: unknown
}

function counter(): () => string {
  let n = 0
  return () => String(++n)
}

const encoder = new TextEncoder()
const LARGE_MS = 30_000

function source(bytes: Uint8Array, size: number, end: 'close' | 'fail' = 'close'): ReadableStream<Uint8Array> {
  let at = 0
  return new ReadableStream({
    pull(controller) {
      if (at < bytes.length) {
        controller.enqueue(bytes.slice(at, at + size))
        at += size
      } else if (end === 'close') controller.close()
      else controller.error(new Error('reset'))
    },
  })
}

async function events(stream: ReadableStream<Uint8Array>): Promise<Event[]> {
  const text = await new Response(stream).text()
  return text
    .split('\n\n')
    .filter((part) => part !== '')
    .map((part) => {
      const [event = '', data = ''] = part.split('\n')
      return { event: event.replace('event: ', ''), data: JSON.parse(data.replace('data: ', '')) as unknown }
    })
}

async function run(input: string, signatures = new SignatureStore(), end: 'close' | 'fail' = 'close'): Promise<Event[]> {
  const bytes = encoder.encode(input)
  const whole = await events(toMessageStream(source(bytes, bytes.length || 1, end), { model: 'mine', signatures, newId: counter() }))
  const split = await events(toMessageStream(source(bytes, 1, end), { model: 'mine', signatures: new SignatureStore(), newId: counter() }))
  expect(split).toEqual(whole)
  return whole
}

const line = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`
const delta = (value: unknown, finish: string | null = null): string => line({ model: 'theirs', choices: [{ index: 0, delta: value, finish_reason: finish }] })
const done = 'data: [DONE]\n\n'
const call = (index: number, part: { id?: string; name?: string; args?: string; signature?: string }): string =>
  delta({
    tool_calls: [
      {
        index,
        ...(part.id === undefined ? {} : { id: part.id }),
        function: { ...(part.name === undefined ? {} : { name: part.name }), ...(part.args === undefined ? {} : { arguments: part.args }) },
        ...(part.signature === undefined ? {} : { extra_content: { google: { thought_signature: part.signature } } }),
      },
    ],
  })

const event = (name: string, rest: Record<string, unknown> = {}): Event => ({ event: name, data: { type: name, ...rest } })
const start = event('message_start', {
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'mine',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  },
})
const textStart = (index: number): Event => event('content_block_start', { index, content_block: { type: 'text', text: '' } })
const toolStart = (index: number, id: string, name: string): Event =>
  event('content_block_start', { index, content_block: { type: 'tool_use', id, name, input: {} } })
const text = (index: number, value: string): Event => event('content_block_delta', { index, delta: { type: 'text_delta', text: value } })
const json = (index: number, value: string): Event => event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: value } })
const stop = (index: number): Event => event('content_block_stop', { index })
const end = (reason: string, usage = { input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 }): Event[] => [
  event('message_delta', { delta: { stop_reason: reason, stop_sequence: null }, usage }),
  event('message_stop'),
]
const failed = (message: string): Event => event('error', { error: { type: 'api_error', message } })
const cutOff = 'the model service ended the answer early'

describe('chat completion stream to message stream', () => {
  test('text is streamed with usage at the end, skipping comments and reasoning, across any byte split', async () => {
    const usage = { prompt_tokens: 10, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 6 } }
    const input = `: keep-alive\n\n${delta({ role: 'assistant', reasoning_content: 'hmm' })}${delta({ content: 'çay ' })}${delta({ content: '☕' }, 'stop')}${line({ choices: [], usage })}${done}`
    expect(await run(input.replaceAll('\n', '\r\n'))).toEqual([
      start,
      textStart(0),
      text(0, 'çay '),
      text(0, '☕'),
      stop(0),
      ...end('end_turn', { input_tokens: 4, cache_read_input_tokens: 6, output_tokens: 4 }),
    ])
  })

  test('interleaved parallel calls never overlap and keep their signatures', async () => {
    const signatures = new SignatureStore()
    const input = [
      delta({ content: 'ok' }),
      call(0, { id: 'a', name: 'Read', args: '{"p":', signature: 'sig' }),
      call(1, { id: 'b', name: 'List', args: '{"d":' }),
      call(0, { args: '1}' }),
      call(1, { args: '2}' }),
      delta({ content: 'after' }),
      delta({}, 'tool_calls'),
      done,
    ].join('')
    expect(await run(input, signatures)).toEqual([
      start,
      textStart(0),
      text(0, 'ok'),
      stop(0),
      toolStart(1, 'toolu_2', 'Read'),
      json(1, '{"p":'),
      json(1, '1}'),
      stop(1),
      toolStart(2, 'toolu_3', 'List'),
      json(2, '{"d":2}'),
      stop(2),
      textStart(3),
      text(3, 'after'),
      stop(3),
      ...end('tool_use'),
    ])
    expect([signatures.get('toolu_2'), signatures.get('toolu_3')]).toEqual(['sig', undefined])
  })

  test('empty arguments become an empty object', async () => {
    const input = `${call(0, { id: 'a', name: 'Now', args: '' })}${call(1, { id: 'b', name: 'Now' })}${done}`
    expect(await run(input)).toEqual([
      start,
      toolStart(0, 'toolu_2', 'Now'),
      json(0, '{}'),
      stop(0),
      toolStart(1, 'toolu_3', 'Now'),
      json(1, '{}'),
      stop(1),
      ...end('tool_use'),
    ])
  })

  test('calls that share an index or have none are told apart by their id and name', async () => {
    const bare = (name: string): string => delta({ tool_calls: [{ function: { name, arguments: '{}' } }] })
    const shared = `${call(0, { id: 'a', name: 'A', args: '{}' })}${call(0, { id: 'b', name: 'B', args: '{}' })}${done}`
    for (const input of [shared, `${bare('A')}${bare('B')}${done}`])
      expect(await run(input)).toEqual([
        start,
        toolStart(0, 'toolu_2', 'A'),
        json(0, '{}'),
        stop(0),
        toolStart(1, 'toolu_3', 'B'),
        json(1, '{}'),
        stop(1),
        ...end('tool_use'),
      ])
  })

  test('fragments that repeat the id and name without an index stay one call', async () => {
    const part = (args: string): string => delta({ tool_calls: [{ id: 'a', function: { name: 'Read', arguments: args } }] })
    expect(await run(`${part('{"p":')}${part('1}')}${done}`)).toEqual([
      start,
      toolStart(0, 'toolu_2', 'Read'),
      json(0, '{"p":'),
      json(0, '1}'),
      stop(0),
      ...end('tool_use'),
    ])
  })

  test('a shared index with an empty or missing id and another name is another call', async () => {
    const two = [start, toolStart(0, 'toolu_2', 'A'), json(0, '{}'), stop(0), toolStart(1, 'toolu_3', 'B'), json(1, '{}'), stop(1), ...end('tool_use')]
    expect(await run(`${call(0, { id: 'a', name: 'A', args: '{}' })}${call(0, { id: '', name: 'B', args: '{}' })}${done}`)).toEqual(two)
    expect(await run(`${call(0, { name: 'A', args: '{}' })}${call(0, { name: 'B', args: '{}' })}${done}`)).toEqual(two)
  })

  test('parallel calls to the same tool stay two calls', async () => {
    const two = [
      start,
      toolStart(0, 'toolu_2', 'Read'),
      json(0, '{"p":1}'),
      stop(0),
      toolStart(1, 'toolu_3', 'Read'),
      json(1, '{"p":2}'),
      stop(1),
      ...end('tool_use'),
    ]
    const bare = (id: string, args: string): string => delta({ tool_calls: [{ id, function: { name: 'Read', arguments: args } }] })
    const first = { name: 'Read', args: '{"p":1}' }
    const second = { name: 'Read', args: '{"p":2}' }
    for (const input of [
      `${call(0, { id: 'a', ...first })}${call(0, { id: 'b', ...second })}`,
      `${call(0, first)}${call(1, second)}`,
      `${bare('a', first.args)}${bare('b', second.args)}`,
    ])
      expect(await run(`${input}${done}`)).toEqual(two)
  })

  test('a name that arrives after the id starts the call then', async () => {
    const input = `${call(0, { id: 'a', args: '{"p":' })}${call(0, { name: 'Read' })}${call(0, { args: '1}' })}${done}`
    expect(await run(input)).toEqual([start, toolStart(0, 'toolu_2', 'Read'), json(0, '{"p":'), json(0, '1}'), stop(0), ...end('tool_use')])
  })

  test('a call cut off by the length limit ends the answer with max_tokens', async () => {
    const cut = call(0, { id: 'a', name: 'Read', args: '{"p":' })
    const limit = delta({}, 'length')
    const live = [start, toolStart(0, 'toolu_2', 'Read'), json(0, '{"p":'), stop(0)]
    expect(await run(`${cut}${limit}${done}`)).toEqual([...live, ...end('max_tokens')])
    expect(await run(`${cut}${limit}`)).toEqual([...live, ...end('max_tokens')])
    expect(await run(`${cut}${call(1, { id: 'b', name: 'List', args: '{"d":' })}${limit}${done}`)).toEqual([...live, ...end('max_tokens')])
  })

  test('complete calls are kept when the length limit is reached', async () => {
    const input = `${call(0, { id: 'a', name: 'Read', args: '{}' })}${call(1, { id: 'b', name: 'List', args: '{}' })}${delta({}, 'length')}${done}`
    expect(await run(input)).toEqual([
      start,
      toolStart(0, 'toolu_2', 'Read'),
      json(0, '{}'),
      stop(0),
      toolStart(1, 'toolu_3', 'List'),
      json(1, '{}'),
      stop(1),
      ...end('max_tokens'),
    ])
  })

  test('a cut off call whose name never arrived is dropped without a block', async () => {
    const nameless = call(0, { id: 'a', args: '{"p":' })
    const limit = `${delta({}, 'length')}${done}`
    expect(await run(`${nameless}${limit}`)).toEqual([start, ...end('max_tokens')])
    expect(await run(`${nameless}${call(1, { id: 'b', name: 'List', args: '{}' })}${delta({ content: 'x' })}${limit}`)).toEqual([
      start,
      toolStart(0, 'toolu_3', 'List'),
      json(0, '{}'),
      stop(0),
      textStart(1),
      text(1, 'x'),
      stop(1),
      ...end('max_tokens'),
    ])
  })

  test('a broken call is still an error for every other ending', async () => {
    const broken = [start, toolStart(0, 'toolu_2', 'Read'), json(0, '{"p":'), failed('the model service sent a tool call that could not be read')]
    const cut = call(0, { id: 'a', name: 'Read', args: '{"p":' })
    for (const finish of ['stop', 'tool_calls', 'content_filter']) expect(await run(`${cut}${delta({}, finish)}${done}`)).toEqual(broken)
  })

  const big = 1024 * 1024
  const tooMuch = failed('the model service sent more data than can be held')
  const count = MODEL_BODY_MAX_BYTES / big + 1
  const large = (input: string): Promise<Event[]> => events(toMessageStream(source(encoder.encode(input), big), { model: 'mine', newId: counter() }))

  test('a line over the size limit is an error, whether or not it ends', async () => {
    const endless = `data: ${'a'.repeat(MODEL_BODY_MAX_BYTES)}`
    expect(await large(endless)).toEqual([start, tooMuch])
    expect(await large(`${endless}\n\n${done}`)).toEqual([start, tooMuch])
  })

  test(
    'buffered tool arguments and held text are limited across all blocks',
    async () => {
      const part = 'a'.repeat(big)
      const alone = await large(`${call(0, { id: 'a', name: 'Read', args: part }).repeat(count)}${done}`)
      expect(alone.at(-1)).toEqual(tooMuch)
      const held = Array.from({ length: count }, (_, index) => call(index + 1, { id: `c${String(index)}`, name: 'Read', args: part })).join('')
      expect(await large(`${call(0, { id: 'a', name: 'Read' })}${held}${done}`)).toEqual([start, toolStart(0, 'toolu_2', 'Read'), tooMuch])
      const after = `${call(0, { id: 'a', name: 'Read' })}${delta({ content: part }).repeat(count)}${done}`
      expect(await large(after)).toEqual([start, toolStart(0, 'toolu_2', 'Read'), tooMuch])
    },
    LARGE_MS,
  )

  test(
    'live text longer than the size limit is not held',
    async () => {
      const got = await large(`${delta({ content: 'a'.repeat(big) }).repeat(count)}${done}`)
      expect(got.length).toBe(count + 5)
      expect(got.slice(-3)).toEqual([stop(0), ...end('end_turn')])
    },
    LARGE_MS,
  )

  test('the done mark ends the answer and cancels a service stream that stays open', async () => {
    let cancelled = false
    const open = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`${delta({ content: 'a' })}${done}`))
      },
      cancel() {
        cancelled = true
      },
    })
    expect(await events(toMessageStream(open, { model: 'mine', newId: counter() }))).toEqual([start, textStart(0), text(0, 'a'), stop(0), ...end('end_turn')])
    expect(cancelled).toBe(true)
  })

  test('a finish reason or the done mark alone ends the answer', async () => {
    const whole = [start, textStart(0), text(0, 'a'), stop(0)]
    expect(await run(delta({ content: 'a' }, 'length'))).toEqual([...whole, ...end('max_tokens')])
    expect(await run(`${delta({ content: 'a' })}${done}`)).toEqual([...whole, ...end('end_turn')])
    expect(await run(delta({ content: 'a' }, 'content_filter').trimEnd())).toEqual([...whole, ...end('refusal')])
  })

  test('an answer with neither is an error', async () => {
    const whole = [start, textStart(0), text(0, 'a'), failed(cutOff)]
    expect(await run(delta({ content: 'a' }))).toEqual(whole)
    expect(await run(`${delta({ content: 'a' })}data: {"choi`)).toEqual(whole)
    expect(await run(delta({ content: 'a' }), new SignatureStore(), 'fail')).toEqual(whole)
    expect(await run('')).toEqual([start, failed(cutOff)])
  })

  test('an error inside the stream is reported masked and nothing follows', async () => {
    const input = `${line({ error: { message: 'boom sk-abcdefgh12345' } })}${delta({ content: 'a' })}${done}`
    expect(await run(input)).toEqual([start, failed('boom sk-***')])
  })

  test('data that cannot be read or broken tool arguments are errors', async () => {
    expect(await run('data: {oops\n\n')).toEqual([start, failed('the model service sent data that could not be read')])
    expect(await run('data: 5\n\n')).toEqual([start, failed('the model service sent data that could not be read')])
    expect(await run(`${call(0, { id: 'a', name: 'Read', args: '{"p":' })}${done}`)).toEqual([
      start,
      toolStart(0, 'toolu_2', 'Read'),
      json(0, '{"p":'),
      failed('the model service sent a tool call that could not be read'),
    ])
    expect(await run(`${call(0, { id: 'a', args: '{}' })}${done}`)).toEqual([start, failed('the model service sent a tool call that could not be read')])
  })

  test('cancelling the answer cancels the service stream', async () => {
    let cancelled = false
    const silent = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true
      },
    })
    const reader = toMessageStream(silent, { model: 'mine', newId: counter() }).getReader()
    await reader.read()
    const pending = reader.read()
    await reader.cancel()
    await pending
    expect(cancelled).toBe(true)
  })
})

describe('the key of the connection in a stream', () => {
  test('is masked in the error event', async () => {
    const body = new Response('data: {"error":{"message":"bad key plain-secret-value"}}\n\n').body
    if (body === null) throw new Error('no body')
    const text = await new Response(toMessageStream(body, { model: 'm', newId: () => '1', key: 'plain-secret-value' })).text()
    expect(text).toContain('bad key ***')
    expect(text).not.toContain('plain-secret-value')
  })
})
