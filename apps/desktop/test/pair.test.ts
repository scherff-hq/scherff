import { expect, test } from 'bun:test'
import { failureText, pairWithHub } from '../src/pair'
import type { PairInput } from '../src/pair'
import { bodyOf, urlOf } from './support'

const INPUT: PairInput = { origin: 'https://hub.example.test/p', code: 'c'.repeat(43), name: 'Work Mac', appVersion: '0.1.0' }

function answer(response: Response): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return () => Promise.resolve(response)
}

test('the pair request carries the desktop platform and the code', async () => {
  const seen: { url: string; init: RequestInit | undefined }[] = []
  const outcome = await pairWithHub((input, init) => {
    seen.push({ url: urlOf(input), init })
    return Promise.resolve(Response.json({ token: 't'.repeat(43), apiVersion: 1 }))
  }, INPUT)
  expect(outcome).toEqual({ kind: 'paired', token: 't'.repeat(43) })
  expect(seen[0]?.url).toBe('https://hub.example.test/p/pair')
  expect(bodyOf(seen[0]?.init)).toEqual({ code: INPUT.code, name: 'Work Mac', platform: 'desktop', appVersion: '0.1.0' })
})

test('every failure maps to its own outcome and text', async () => {
  const invalid = await pairWithHub(answer(Response.json({ code: 'pair_invalid' }, { status: 401 })), INPUT)
  expect(invalid).toEqual({ kind: 'invalid_code' })
  const many = { kind: 'too_many', retryAfter: 12 } as const
  expect(await pairWithHub(answer(Response.json({}, { status: 429, headers: { 'retry-after': '12' } })), INPUT)).toEqual(many)
  expect(await pairWithHub(answer(Response.json({}, { status: 500 })), INPUT)).toEqual({ kind: 'server' })
  expect(await pairWithHub(answer(Response.json({ token: 'short' })), INPUT)).toEqual({ kind: 'server' })
  expect(await pairWithHub(() => Promise.reject(new Error('offline')), INPUT)).toEqual({ kind: 'network' })
  expect(await pairWithHub(() => Promise.reject(new Error('invalid peer certificate')), INPUT)).toEqual({ kind: 'certificate' })
  expect(failureText(many)).toEqual({ key: 'app.err_many', params: { seconds: 12 } })
  expect(failureText({ kind: 'network' })).toEqual({ key: 'app.err_network' })
})
