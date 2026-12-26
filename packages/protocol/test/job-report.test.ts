import { describe, expect, test } from 'bun:test'
import { JOB_COMMAND_MAX, JOB_REPORT_MAX_BYTES, JOB_TEXT_MAX, jobEndState, parseJobReport } from '../src/index'

const BASE = 'done=1\nfail=0\nlog=10\n'

describe('jobEndState', () => {
  test('a clean end is finished', () => {
    expect(jobEndState({ done: 26, fail: 0, total: 26, exitCode: 0 })).toEqual({ state: 'finished' })
  })

  test('a non-zero exit code is failed', () => {
    expect(jobEndState({ done: 26, fail: 0, total: 26, exitCode: 2 })).toEqual({ state: 'failed' })
    expect(jobEndState({ done: 2, fail: 0, total: 7, exitCode: 2 })).toEqual({ state: 'failed' })
  })

  test('failed items count as processed, so nothing is missing', () => {
    expect(jobEndState({ done: 24, fail: 2, total: 26, exitCode: 0 })).toEqual({ state: 'failed' })
  })

  test('fewer processed than the total is failed and incomplete', () => {
    expect(jobEndState({ done: 2, fail: 0, total: 7, exitCode: 0 })).toEqual({ state: 'failed', reason: 'incomplete' })
    expect(jobEndState({ done: 2, fail: 1, total: 7 })).toEqual({ state: 'failed', reason: 'incomplete' })
  })

  test('without a total nothing can be missing', () => {
    expect(jobEndState({ done: 0, fail: 0 })).toEqual({ state: 'finished' })
    expect(jobEndState({ done: 3, fail: 1 })).toEqual({ state: 'failed' })
  })
})

describe('parseJobReport', () => {
  test('reads every key and ignores unknown ones and the order', () => {
    expect(parseJobReport('later=x\nlog=120\nfail=1\ndone=3\nexit=0\nbytes=5\ntotal=9\nnow=step 2\n')).toEqual({
      done: 3,
      fail: 1,
      log: 120,
      exit: 0,
      bytes: 5,
      total: 9,
      now: 'step 2',
    })
  })

  test('leaves optional keys out when they are absent', () => {
    expect(parseJobReport(BASE)).toStrictEqual({ done: 1, fail: 0, log: 10 })
  })

  test('now keeps quotes, backslashes, equals signs and Turkish letters', () => {
    expect(parseJobReport(`${BASE}now= "a" 'b' \\n c=d=e çğış \n`)?.now).toBe(`"a" 'b' \\n c=d=e çğış`)
  })

  test('now drops control characters and a character cut in the middle', () => {
    const cut = new TextDecoder().decode(new TextEncoder().encode('ağ').subarray(0, 2))
    expect(parseJobReport(`${BASE}now=\u001b[1m${cut}\tx\r\n`)?.now).toBe('[1max')
  })

  test('now is cut to the text limit without splitting a surrogate pair', () => {
    expect(parseJobReport(`${BASE}now=${'x'.repeat(JOB_TEXT_MAX + 50)}`)?.now).toBe('x'.repeat(JOB_TEXT_MAX))
    expect(parseJobReport(`${BASE}now=${'x'.repeat(JOB_TEXT_MAX - 1)}😀`)?.now).toBe('x'.repeat(JOB_TEXT_MAX - 1))
  })

  test('an empty now is left out', () => {
    expect(parseJobReport(`${BASE}now= \u0001 \n`)).toStrictEqual({ done: 1, fail: 0, log: 10 })
  })

  test('a missing required key is refused', () => {
    expect(parseJobReport('fail=0\nlog=10\n')).toBeUndefined()
    expect(parseJobReport('done=1\nlog=10\n')).toBeUndefined()
    expect(parseJobReport('done=1\nfail=0\n')).toBeUndefined()
    expect(parseJobReport('')).toBeUndefined()
  })

  test('numbers that are negative, fractional, empty or too big are refused', () => {
    for (const bad of ['-1', '1.5', '', 'x', '1e3', ' 2', '99999999999999999999']) {
      expect(parseJobReport(`done=${bad}\nfail=0\nlog=10\n`)).toBeUndefined()
      expect(parseJobReport(`${BASE}exit=${bad}\n`)).toBeUndefined()
    }
  })

  test('the limits', () => {
    expect(JOB_REPORT_MAX_BYTES).toBe(4096)
    expect(JOB_COMMAND_MAX).toBe(16384)
  })
})
