import { expect, test } from 'bun:test'
import { sniffImage } from '../src/files'

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)
const text = (value: string): number[] => Array.from(new TextEncoder().encode(value))

test('sniffImage recognises png, jpeg, gif and webp by their magic numbers', () => {
  expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('png')
  expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg')
  expect(sniffImage(bytes(...text('GIF89a')))).toBe('gif')
  expect(sniffImage(bytes(...text('GIF87a')))).toBe('gif')
  expect(sniffImage(bytes(...text('RIFF'), 1, 2, 3, 4, ...text('WEBP')))).toBe('webp')
})

test('sniffImage gives undefined for text, other riff files and short input', () => {
  expect(sniffImage(bytes(...text('hello world')))).toBeUndefined()
  expect(sniffImage(bytes(...text('RIFF'), 1, 2, 3, 4, ...text('WAVE')))).toBeUndefined()
  expect(sniffImage(bytes())).toBeUndefined()
  expect(sniffImage(bytes(0x89, 0x50))).toBeUndefined()
})
