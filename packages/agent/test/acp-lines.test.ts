import { describe, expect, test } from 'bun:test'
import { LineBuffer } from '../src/acp/lines'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('LineBuffer', () => {
  test('returns complete lines and keeps the partial tail for the next chunk', () => {
    const buffer = new LineBuffer()
    expect(buffer.push(bytes('{"a":1}\n{"b"'))).toEqual(['{"a":1}'])
    expect(buffer.push(bytes(':2}\n'))).toEqual(['{"b":2}'])
  })

  test('strips CRLF and skips blank lines', () => {
    const buffer = new LineBuffer()
    expect(buffer.push(bytes('one\r\n\r\ntwo\r\n'))).toEqual(['one', 'two'])
  })

  test('a CR split from its LF across chunks is still stripped', () => {
    const buffer = new LineBuffer()
    expect(buffer.push(bytes('one\r'))).toEqual([])
    expect(buffer.push(bytes('\ntwo\n'))).toEqual(['one', 'two'])
  })

  test('a multi byte character split across chunks is decoded whole', () => {
    const buffer = new LineBuffer()
    const encoded = bytes('ş\n')
    expect(buffer.push(encoded.slice(0, 1))).toEqual([])
    expect(buffer.push(encoded.slice(1))).toEqual(['ş'])
  })

  test('flush returns an unterminated last line once', () => {
    const buffer = new LineBuffer()
    buffer.push(bytes('tail'))
    expect(buffer.flush()).toEqual(['tail'])
    expect(buffer.flush()).toEqual([])
  })

  test('a line longer than the pending limit is emitted in pieces instead of growing without bound', () => {
    const buffer = new LineBuffer(4, undefined)
    expect(buffer.push(bytes('abcdefghij'))).toEqual(['abcd', 'efgh'])
    expect(buffer.flush()).toEqual(['ij'])
  })

  test('in drop mode an oversized line is discarded to its newline and reported once', () => {
    const dropped: number[] = []
    const buffer = new LineBuffer(5, (length) => dropped.push(length))
    expect(buffer.push(bytes('ok\nabcdefgh'))).toEqual(['ok'])
    expect(buffer.push(bytes('ijkl'))).toEqual([])
    expect(buffer.push(bytes('mn\nnext\n'))).toEqual(['next'])
    expect(dropped).toHaveLength(1)
  })

  test('in drop mode a whole oversized line inside one chunk is dropped and its neighbours survive', () => {
    const dropped: number[] = []
    const buffer = new LineBuffer(5, (length) => dropped.push(length))
    expect(buffer.push(bytes('a\nabcdefghij\nb\n'))).toEqual(['a', 'b'])
    expect(dropped).toEqual([10])
  })
})
