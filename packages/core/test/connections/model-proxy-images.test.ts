import { describe, expect } from 'bun:test'
import { MODEL_STREAMS_PER_MACHINE } from '@scherff/protocol'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { manualClock } from '../support/manual-clock'
import { withModel } from '../support/model-rig'
import { chatAnswer, post, service, sse } from '../support/model-service'

const PING = 'event: ping\ndata: {"type":"ping"}\n\n'
const NOTE = '[image not shown: this model cannot read images]'
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100))
const openai = (wire: 'messages' | 'chat') => ({ kind: 'openai' as const, wire, baseUrl: (url: string) => `${url}/v1` })
const SHAPES = [openai('messages'), openai('chat'), { kind: 'gemini' as const }]

const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
const PLAIN = { model: 'm', max_tokens: 7, messages: [{ role: 'user', content: 'hello' }] }
const SHOWN = { ...PLAIN, messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }, image] }] }
const IN_RESULT = {
  ...PLAIN,
  messages: [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [image] }] },
  ],
}

const NO_VISION = 'image input is not supported - hint: if this is unexpected, you may need to provide the mmproj'
const refusal = (message = NO_VISION, status = 500) => Response.json({ error: { code: status, message, type: 'server_error' } }, { status })
const carries = (body: unknown): boolean => /"image(_url)?"/.test(JSON.stringify(body))
const textOnly = (answer: () => Response = () => chatAnswer()) => service((sent) => (carries(sent.body) ? refusal() : answer()))

describe('a model that cannot read images', () => {
  eachStore('is asked once more without them and then not sent them again', async (env) => {
    for (const shape of SHAPES) {
      for (const body of [SHOWN, IN_RESULT]) {
        const up = textOnly()
        await withModel(env, { ...shape, proxy: { fetch: up.fetch } }, async (rig) => {
          expect((await rig.call(rig.tokens.mac, 'v1/messages', post(body))).status).toBe(200)
          expect(up.seen.map((s) => carries(s.body))).toEqual([true, false])
          expect(JSON.stringify(up.seen[1]?.body)).toContain(NOTE)
          expect((await rig.call(rig.tokens.mac, 'v1/messages', post(body))).status).toBe(200)
          expect(up.seen.map((s) => carries(s.body))).toEqual([true, false, false])
          expect((await rig.call(rig.tokens.mac, 'v1/messages', post({ ...body, model: 'other' }))).status).toBe(200)
          expect(up.seen.map((s) => carries(s.body))).toEqual([true, false, false, true, false])
        })
      }
    }
  })

  eachStore('is not asked twice for a request without images, or more than once again', async (env) => {
    for (const shape of SHAPES) {
      const up = service(() => refusal())
      await withModel(env, { ...shape, proxy: { fetch: up.fetch } }, async (rig) => {
        expect((await rig.call(rig.tokens.mac, 'v1/messages', post(PLAIN))).status).toBe(500)
        expect(up.seen).toHaveLength(1)
        const res = await rig.call(rig.tokens.mac, 'v1/messages', post(SHOWN))
        expect(res.status).toBe(500)
        expect(await res.text()).toContain('mmproj')
        expect(up.seen).toHaveLength(3)
      })
    }
  })

  eachStore('leaves other image errors as they are', async (env) => {
    for (const shape of SHAPES) {
      for (const message of ['image exceeds 5 MB maximum', 'Could not process image']) {
        const up = service(() => refusal(message, 400))
        await withModel(env, { ...shape, proxy: { fetch: up.fetch } }, async (rig) => {
          for (const count of [1, 2]) {
            const res = await rig.call(rig.tokens.mac, 'v1/messages', post(SHOWN))
            expect(res.status).toBe(400)
            expect(await res.text()).toContain(message)
            expect(up.seen).toHaveLength(count)
            expect(carries(up.seen.at(-1)?.body)).toBe(true)
          }
        })
      }
    }
  })

  eachStore('does not change what an endless error becomes', async (env) => {
    const up = service(() => new Response('x'.repeat(100_000), { status: 500 }))
    await withModel(env, { ...openai('messages'), proxy: { fetch: up.fetch } }, async (rig) => {
      const res = await rig.call(rig.tokens.mac, 'v1/messages', post(SHOWN))
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ type: 'error', error: { type: 'api_error', message: 'the model service answered with status 500' } })
      expect(up.seen).toHaveLength(1)
    })
  })

  eachStore('is left alone on an anthropic connection', async (env) => {
    const up = service(() => refusal())
    await withModel(env, { proxy: { fetch: up.fetch } }, async (rig) => {
      expect((await rig.call(rig.tokens.mac, 'v1/messages', post(SHOWN))).status).toBe(500)
      expect(up.seen).toHaveLength(1)
    })
  })

  eachStore('keeps pinging through the second attempt and ends with its stream', async (env) => {
    const clock = manualClock()
    const answers: ((response: Response) => void)[] = []
    const up = service(() => new Promise<Response>((done) => answers.push(done)))
    await withModel(env, { ...openai('chat'), proxy: { fetch: up.fetch, clock } }, async (rig) => {
      const pending = rig.call(rig.tokens.mac, 'v1/messages', post({ ...SHOWN, stream: true }))
      await tick()
      clock.advance(20_000)
      const reader = (await pending).body?.getReader()
      const read = async () => new TextDecoder().decode((await reader?.read())?.value)
      expect(await read()).toBe(PING)
      answers[0]?.(refusal())
      await until(() => answers.length === 2)
      clock.advance(15_000)
      expect(await read()).toBe(PING)
      answers[1]?.(sse('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
      expect(await read()).toStartWith('event: message_start\n')
      await reader?.cancel()
    })
  })

  eachStore('uses one stream slot, and leaving aborts the second attempt', async (env) => {
    let aborted = 0
    let sent = 0
    const stub = ((_url: string, init: RequestInit) => {
      sent += 1
      if (carries(JSON.parse(new TextDecoder().decode(init.body as Uint8Array)))) return Promise.resolve(refusal())
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => {
          aborted += 1
          reject(new Error('aborted'))
        }),
      )
    }) as unknown as typeof fetch
    const clock = manualClock()
    await withModel(env, { ...openai('chat'), proxy: { fetch: stub, clock } }, async (rig) => {
      const open = []
      for (let i = 0; i < MODEL_STREAMS_PER_MACHINE; i++) {
        const before = sent
        const pending = rig.call(rig.tokens.mac, 'v1/messages', post({ ...SHOWN, model: `m${String(i)}`, stream: true }))
        await until(() => sent === before + 2)
        clock.advance(20_000)
        const res = await pending
        expect(res.status).toBe(200)
        open.push(res)
      }
      expect((await rig.call(rig.tokens.mac, 'v1/messages', post(PLAIN))).status).toBe(429)
      for (const res of open) await res.body?.cancel()
      await until(() => aborted === MODEL_STREAMS_PER_MACHINE)
    })
  })
})
