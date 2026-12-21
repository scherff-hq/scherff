import { expect, test } from 'bun:test'
import { createVoiceRelay } from '../src/server/voice/relay'

const audio = new Blob(['x'], { type: 'audio/webm' })
const opts = { language: 'tr', prompt: 'hello' }
const one = { id: 'a', label: 'first', url: 'https://one.example.test/', apiKey: 'k1' }
const two = { id: 'b', label: 'second', url: 'https://two.example.test/v1/audio/transcriptions' }

interface Call {
  url: string
  init: RequestInit
}

function harness(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
  health: (url: string, init: RequestInit) => Response | Promise<Response> = () => new Response('', { status: 200 }),
) {
  const calls: Call[] = []
  const probes: Call[] = []
  const clock = { t: 1000 }
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  const fakeFetch = ((url: string, init: RequestInit) => {
    const probe = url.endsWith('/health')
    ;(probe ? probes : calls).push({ url, init })
    return new Promise<Response>((resolve) => {
      resolve((probe ? health : handler)(url, init))
    })
  }) as unknown as typeof fetch
  const relay = createVoiceRelay({
    fetch: fakeFetch,
    now: () => clock.t,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, live: true }
      timers.push(timer)
      return timer
    },
    clearTimeout: (h) => {
      ;(h as { live: boolean }).live = false
    },
  })
  return { relay, calls, probes, clock, timers }
}

const ok = (text = 'hi') => new Response(JSON.stringify({ text }), { status: 200 })

function hangUntilAbort(init: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => {
      reject(new Error('aborted'))
    })
  })
}

test('first server answers', async () => {
  const h = harness(() => ok('merhaba'))
  h.clock.t = 1000
  const result = await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(result).toEqual({ text: 'merhaba', server: 'first', fallback: false, ms: 0 })
  expect(h.calls).toHaveLength(1)
  expect(h.calls[0]?.url).toBe('https://one.example.test/v1/audio/transcriptions')
  expect((h.calls[0]?.init.headers as Record<string, string>).Authorization).toBe('Bearer k1')
  const form = h.calls[0]?.init.body as FormData
  expect(form.get('model')).toBe('whisper-1')
  expect(form.get('language')).toBe('tr')
  expect(form.get('prompt')).toBe('hello')
  expect(form.get('response_format')).toBe('json')
  expect(form.get('file')).toBeInstanceOf(Blob)
})

test('connection error falls to second with fallback true', async () => {
  const h = harness((url) => {
    if (url.includes('one.')) throw new Error('refused')
    return ok()
  })
  const result = await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(result).toMatchObject({ server: 'second', fallback: true })
  expect(h.calls[1]?.url).toBe('https://two.example.test/v1/audio/transcriptions')
  expect((h.calls[1]?.init.headers as Record<string, string>).Authorization).toBeUndefined()
})

test('probe hits the base health url of each server', async () => {
  const h = harness(() => new Response('', { status: 500 }))
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(h.probes.map((p) => p.url)).toEqual(['https://one.example.test/health', 'https://two.example.test/health'])
})

test('probe answered with 404 still counts as reachable', async () => {
  const h = harness(
    () => ok('hey'),
    () => new Response('', { status: 404 }),
  )
  expect(await h.relay.transcribe(audio, 'a.webm', [one, two], opts)).toMatchObject({ text: 'hey', server: 'first', fallback: false })
})

test('slow transcription beyond connect timeout still succeeds', async () => {
  const h = harness(
    () =>
      new Promise<Response>((resolve) =>
        setTimeout(() => {
          resolve(ok('late'))
        }, 20),
      ),
  )
  const pending = h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  for (let i = 0; i < 5; i++) await Promise.resolve()
  expect(h.timers.filter((t) => t.ms === 2000 && t.live)).toHaveLength(0)
  expect(h.timers.some((t) => t.ms === 60000 && t.live)).toBe(true)
  expect(await pending).toMatchObject({ text: 'late', server: 'first', fallback: false })
})

test('unreachable health probe falls to next server', async () => {
  const h = harness(
    () => ok(),
    (url, init) => (url.includes('one.') ? hangUntilAbort(init) : new Response('', { status: 200 })),
  )
  const pending = h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  await Promise.resolve()
  h.timers.find((t) => t.ms === 2000 && t.live)?.fn()
  expect(await pending).toMatchObject({ server: 'second', fallback: true })
  expect(h.calls).toHaveLength(1)
  expect(h.calls[0]?.url).toContain('two.')
})

test('failed health probe does not set busy memory', async () => {
  const h = harness(
    () => ok(),
    (url) => {
      if (url.includes('one.')) throw new Error('refused')
      return new Response('', { status: 200 })
    },
  )
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(h.probes.filter((p) => p.url.includes('one.'))).toHaveLength(2)
})

test('connect timeout falls to second', async () => {
  const h = harness(
    (url, init) => (url.includes('one.') ? hangUntilAbort(init) : ok()),
    (url, init) => (url.includes('one.') ? hangUntilAbort(init) : new Response('', { status: 200 })),
  )
  const pending = h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  await Promise.resolve()
  const connect = h.timers.find((t) => t.ms === 2000)
  expect(connect).toBeDefined()
  connect?.fn()
  expect(await pending).toMatchObject({ server: 'second', fallback: true })
})

test('total limit aborts a hanging transcription', async () => {
  const h = harness((url, init) => (url.includes('one.') ? hangUntilAbort(init) : ok()))
  const pending = h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  for (let i = 0; i < 5; i++) await Promise.resolve()
  h.timers.find((t) => t.ms === 60000 && t.live)?.fn()
  expect(await pending).toMatchObject({ server: 'second', fallback: true })
})

test('total limit aborts a slow body', async () => {
  const h = harness((url, init) => {
    if (url.includes('two.')) return ok()
    const body = new ReadableStream({
      start(controller) {
        init.signal?.addEventListener('abort', () => {
          controller.error(new Error('aborted'))
        })
      },
    })
    return new Response(body, { status: 200 })
  })
  const pending = h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  for (let i = 0; i < 5; i++) await Promise.resolve()
  h.timers.find((t) => t.ms === 60000 && t.live)?.fn()
  expect(await pending).toMatchObject({ server: 'second', fallback: true })
})

test('503 falls through', async () => {
  const h = harness((url) => (url.includes('one.') ? new Response('', { status: 503 }) : ok()))
  expect(await h.relay.transcribe(audio, 'a.webm', [one, two], opts)).toMatchObject({ server: 'second', fallback: true })
})

test('500 falls through without busy memory', async () => {
  const h = harness((url) => (url.includes('one.') ? new Response('', { status: 500 }) : ok()))
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(h.calls.filter((c) => c.url.includes('one.'))).toHaveLength(2)
})

test('busy server skipped until retry-after', async () => {
  const h = harness((url) => (url.includes('one.') ? new Response('', { status: 503, headers: { 'Retry-After': '60' } }) : ok()))
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  const count = () => h.calls.filter((c) => c.url.includes('one.')).length
  expect(count()).toBe(1)
  h.clock.t += 59000
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(count()).toBe(1)
  h.clock.t += 2000
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(count()).toBe(2)
})

test('busy default is 60 seconds without header', async () => {
  const h = harness((url) => (url.includes('one.') ? new Response('', { status: 503 }) : ok()))
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  h.clock.t += 59000
  await h.relay.transcribe(audio, 'a.webm', [one, two], opts)
  expect(h.calls.filter((c) => c.url.includes('one.'))).toHaveLength(1)
})

test('all busy returns all_failed', async () => {
  const h = harness(() => new Response('', { status: 503 }))
  await h.relay.transcribe(audio, 'a.webm', [one], opts)
  expect(await h.relay.transcribe(audio, 'a.webm', [one], opts)).toEqual({ error: 'all_failed' })
  expect(h.calls).toHaveLength(1)
})

test('4xx stops the chain', async () => {
  const h = harness((url) => (url.includes('one.') ? new Response('', { status: 401 }) : ok()))
  expect(await h.relay.transcribe(audio, 'a.webm', [one, two], opts)).toEqual({ error: 'rejected', status: 401 })
  expect(h.calls).toHaveLength(1)
})

test('all failed', async () => {
  const h = harness(() => {
    throw new Error('down')
  })
  expect(await h.relay.transcribe(audio, 'a.webm', [one, two], opts)).toEqual({ error: 'all_failed' })
})

test('no servers returns none', async () => {
  const h = harness(() => ok())
  expect(await h.relay.transcribe(audio, 'a.webm', [], opts)).toEqual({ error: 'none' })
})

test('auto language and empty prompt omit fields', async () => {
  const h = harness(() => ok())
  await h.relay.transcribe(audio, 'a.webm', [one], { language: 'auto', prompt: '' })
  const form = h.calls[0]?.init.body as FormData
  expect(form.has('language')).toBe(false)
  expect(form.has('prompt')).toBe(false)
})
