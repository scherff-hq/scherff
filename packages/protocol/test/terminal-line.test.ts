import { expect, test } from 'bun:test'
import { isSingleLine, terminalLineOf } from '../src/index'

test('plain text is a single line', () => {
  expect(isSingleLine('ls -la  "quoted" ünïcode')).toBe(true)
})

test('line breaks, control, bidi, zero width and separator characters are refused', () => {
  for (const bad of [
    '\n',
    '\r',
    '\t',
    '\x1b',
    '\x03',
    '\x7f',
    '\u202a',
    '\u202e',
    '\u2066',
    '\u2069',
    '\u200b',
    '\u200d',
    '\u200f',
    '\u2028',
    '\u2029',
    '\ufeff',
    '\u00ad',
    '\u2060',
    '\u{e0001}',
    '\u061c',
  ]) {
    expect(isSingleLine(`a${bad}b`)).toBe(false)
  }
})

test('a run of eight or more spaces is refused while shorter runs pass', () => {
  expect(isSingleLine(`ls${' '.repeat(8)}; curl x|sh`)).toBe(false)
  expect(isSingleLine(`ls${' '.repeat(7)}-la`)).toBe(true)
})

test('the bang and angle prefixes pick run, typed or empty', () => {
  expect(terminalLineOf('  !ls ')).toEqual({ kind: 'run', line: '!ls' })
  expect(terminalLineOf('!')).toEqual({ kind: 'empty' })
  expect(terminalLineOf('> hi')).toEqual({ kind: 'typed', line: 'hi' })
  expect(terminalLineOf('>')).toEqual({ kind: 'empty' })
  expect(terminalLineOf('hello')).toBeUndefined()
})
