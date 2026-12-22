import { describe, expect, test } from 'bun:test'
import { keepAlive } from '../../src/connections/keepalive'
import { manualClock } from '../support/manual-clock'

const OPTIONS = { afterMs: 20_000, everyMs: 15_000 }
const PING = 'event: ping\ndata: {"type":"ping"}\n\n'
const event = (type: string, message: string): string => `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type, message } })}\n\n`
const SSE = { 'content-type': 'text/event-stream' }
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

function rig() {
  const clock = manualClock()
  let aborted = 0
  const options = { ...OPTIONS, clock, abort: () => (aborted += 1) }
  return { clock, options, aborted: () => aborted }
}

function deferred() {
  let resolve: (response: Response) => void = () => undefined
  let reject: (e: Error) => void = () => undefined
  const promise = new Promise<Response>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function source() {
  const encoder = new TextEncoder()
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined
  let cancelled = 0
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
    },
    cancel() {
      cancelled += 1
    },
  })
  return {
    body,
    cancelled: () => cancelled,
    write: (text: string) => controller?.enqueue(encoder.encode(text)),
    close: () => controller?.close(),
  }
}

function collect(response: Response) {
  const seen = { text: '', done: false }
  const reader = response.body?.getReader()
  const decoder = new TextDecoder()
  void (async () => {
    for (;;) {
      const next = await reader?.read().catch(() => ({ done: true as const, value: undefined }))
      if (next === undefined || next.done) {
        seen.done = true
        return
      }
      seen.text += decoder.decode(next.value)
    }
  })()
  return {
    seen,
    cancel: async () => {
      await reader?.cancel()
    },
  }
}

describe('keepAlive', () => {
  test('an answer before the first deadline passes through unchanged, status included', async () => {
    const { options, clock } = rig()
    const upstream = new Response('{"error":1}', { status: 429, headers: { 'retry-after': '9' } })
    const response = await keepAlive(() => Promise.resolve(upstream), options)
    expect(response).toBe(upstream)
    clock.advance(60_000)
  })

  test('an early failure is thrown for the caller to answer', async () => {
    const { options } = rig()
    const failed = keepAlive(() => Promise.reject(new Error('down')), options)
    expect(await failed.catch((e: unknown) => (e instanceof Error ? e.message : ''))).toBe('down')
  })

  test('without headers after 20 seconds the hub opens an event stream and marks every 15 seconds', async () => {
    const { options, clock } = rig()
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(19_999)
    await flush()
    clock.advance(1)
    const response = await pending
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    const { seen } = collect(response)
    await flush()
    expect(seen.text).toBe(PING)
    clock.advance(14_999)
    await flush()
    expect(seen.text).toBe(PING)
    clock.advance(1)
    await flush()
    expect(seen.text).toBe(`${PING}${PING}`)
    const body = source()
    upstream.resolve(new Response(body.body, { status: 200, headers: SSE }))
    await flush()
    body.write('data: one\n\n')
    body.close()
    await flush()
    expect(seen.text).toBe(`${PING}${PING}data: one\n\n`)
    expect(seen.done).toBe(true)
  })

  test('a late error status becomes one error event and the stream ends', async () => {
    const { options, clock } = rig()
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(20_000)
    const { seen } = collect(await pending)
    await flush()
    upstream.resolve(Response.json({ error: { message: 'the model is still loading' } }, { status: 503 }))
    await flush()
    expect(seen.text).toBe(PING + event('overloaded_error', 'the model is still loading'))
    expect(seen.done).toBe(true)
  })

  test('a late error that already has the Claude shape is shown unchanged', async () => {
    const { options, clock } = rig()
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(20_000)
    const { seen } = collect(await pending)
    upstream.resolve(
      Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: maximum context length' } }, { status: 400 }),
    )
    await flush()
    expect(seen.text).toBe(PING + event('invalid_request_error', 'prompt is too long: maximum context length'))
  })

  test('a late connection failure becomes an error event too', async () => {
    const { options, clock } = rig()
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(20_000)
    const { seen } = collect(await pending)
    upstream.reject(new Error('down'))
    await flush()
    expect(seen.text).toBe(PING + event('api_error', 'the model service could not be reached'))
    expect(seen.done).toBe(true)
  })

  test('an event stream that answers in time is pinged while silent, never inside an event', async () => {
    const { options, clock } = rig()
    const body = source()
    const response = await keepAlive(
      () => Promise.resolve(new Response(body.body, { headers: { 'content-type': 'text/event-stream', 'request-id': 'r' } })),
      options,
    )
    expect(response.headers.get('request-id')).toBe('r')
    const { seen } = collect(response)
    await flush()
    expect(seen.text).toBe('')
    body.write('event: a\ndata: 1\n')
    await flush()
    clock.advance(15_000)
    await flush()
    expect(seen.text).toBe('event: a\ndata: 1\n')
    body.write('\n')
    await flush()
    expect(seen.text).toBe(`event: a\ndata: 1\n\n${PING}`)
    clock.advance(15_000)
    await flush()
    expect(seen.text).toBe(`event: a\ndata: 1\n\n${PING}${PING}`)
    body.close()
    await flush()
    expect(seen.done).toBe(true)
  })

  test('an event stream is read only as fast as the client takes it', async () => {
    const { options } = rig()
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        controller.enqueue(new TextEncoder().encode('data: x\n\n'))
      },
    })
    const response = await keepAlive(() => Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } })), options)
    await flush()
    expect(pulled).toBeLessThan(10)
    await response.body?.cancel()
  })

  test('a mark is written only at an event boundary and after 15 seconds of silence', async () => {
    const { options, clock } = rig()
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(20_000)
    const { seen } = collect(await pending)
    const body = source()
    upstream.resolve(new Response(body.body, { status: 200, headers: SSE }))
    await flush()
    body.write('data: one\n\n')
    body.write('data: tw')
    await flush()
    expect(seen.text).toBe(`${PING}data: one\n\ndata: tw`)
    clock.advance(15_000)
    await flush()
    expect(seen.text).toBe(`${PING}data: one\n\ndata: tw`)
    clock.advance(10_000)
    body.write('o\n\n')
    await flush()
    expect(seen.text).toBe(`${PING}data: one\n\ndata: two\n\n${PING}`)
    clock.advance(14_000)
    body.write('data: three\n\n')
    await flush()
    clock.advance(14_999)
    await flush()
    expect(seen.text.endsWith('data: three\n\n')).toBe(true)
    clock.advance(1)
    await flush()
    expect(seen.text.endsWith(`data: three\n\n${PING}`)).toBe(true)
  })

  test('a late answer that is not an event stream ends with an error event', async () => {
    for (const [headers, content] of [
      [{ 'content-type': 'application/json' }, '{"type":"message"}'],
      [{ 'content-type': 'application/json' }, null],
    ] as const) {
      const { options, clock } = rig()
      const upstream = deferred()
      const pending = keepAlive(() => upstream.promise, options)
      clock.advance(20_000)
      const { seen } = collect(await pending)
      upstream.resolve(new Response(content, { headers }))
      await flush()
      expect(seen.text).toBe(PING + event('api_error', 'the model service did not send an event stream'))
      expect(seen.done).toBe(true)
    }
  })

  test('a late answer whose body cannot be cancelled still ends with the error event', async () => {
    const { options, clock } = rig()
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(20_000)
    const { seen } = collect(await pending)
    const stuck = new ReadableStream<Uint8Array>({
      cancel() {
        throw new Error('cannot cancel')
      },
    })
    upstream.resolve(new Response(stuck, { headers: { 'content-type': 'application/json' } }))
    await flush()
    expect(seen.text).toBe(PING + event('api_error', 'the model service did not send an event stream'))
    expect(seen.done).toBe(true)
  })

  test('the content type is matched in any letter case, early and late', async () => {
    const headers = { 'content-type': 'Text/Event-Stream; charset=utf-8' }
    const { options, clock } = rig()
    const early = source()
    const first = collect(await keepAlive(() => Promise.resolve(new Response(early.body, { headers })), options))
    await flush()
    clock.advance(15_000)
    await flush()
    expect(first.seen.text).toBe(PING)
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(20_000)
    const late = collect(await pending)
    const body = source()
    upstream.resolve(new Response(body.body, { headers }))
    await flush()
    body.write('data: one\n\n')
    body.close()
    await flush()
    expect(late.seen.text).toBe(`${PING}data: one\n\n`)
    await first.cancel()
  })

  test('a CRLF boundary is seen, also when it is split, and a stream that ends inside an event gets no ping', async () => {
    const { options, clock } = rig()
    const body = source()
    const { seen } = collect(await keepAlive(() => Promise.resolve(new Response(body.body, { headers: SSE })), options))
    let expected = ''
    for (const parts of [['data: 1\r\n\r\n'], ['data: 2\r\n', '\r\n'], ['data: 3\r', '\n\r', '\n']]) {
      for (const part of parts) {
        body.write(part)
        expected += part
        await flush()
      }
      clock.advance(15_000)
      await flush()
      expected += PING
      expect(seen.text).toBe(expected)
    }
    body.write('data: 4\r\n')
    await flush()
    clock.advance(15_000)
    body.close()
    await flush()
    expect(seen.text).toBe(`${expected}data: 4\r\n`)
    expect(seen.done).toBe(true)
  })

  test('the client leaving aborts the service request once and stops the marks', async () => {
    const { options, clock, aborted } = rig()
    const upstream = deferred()
    const pending = keepAlive(() => upstream.promise, options)
    clock.advance(20_000)
    const handle = collect(await pending)
    await flush()
    await handle.cancel()
    await flush()
    expect(aborted()).toBe(1)
    const body = source()
    upstream.resolve(new Response(body.body, { status: 200, headers: SSE }))
    await flush()
    expect(body.cancelled()).toBe(1)
    const before = handle.seen.text
    clock.advance(60_000)
    await flush()
    expect(handle.seen.text).toBe(before)
  })
})
