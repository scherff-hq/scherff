import { expect, test } from 'bun:test'
import {
  VOICE_MAX_BYTES,
  VOICE_MAX_SECONDS,
  VOICE_MIN_SECONDS,
  voiceConfigPatchSchema,
  voiceConfigViewSchema,
  voiceResultSchema,
  voiceServerInputSchema,
  voiceServerViewSchema,
  voiceStatusSchema,
} from '../src/api/schemas'

test('voice limits', () => {
  expect(VOICE_MAX_BYTES).toBe(10 * 1024 * 1024)
  expect(VOICE_MAX_SECONDS).toBe(300)
  expect(VOICE_MIN_SECONDS).toBe(1)
})

test('server input accepts http and https urls with optional key', () => {
  expect(voiceServerInputSchema.safeParse({ label: 'box', url: 'https://example.test/v1' }).success).toBe(true)
  expect(voiceServerInputSchema.safeParse({ label: 'box', url: 'http://example.test', apiKey: 'k' }).success).toBe(true)
})

test('server input rejects bad url, label length and key length', () => {
  expect(voiceServerInputSchema.safeParse({ label: 'box', url: 'ftp://example.test' }).success).toBe(false)
  expect(voiceServerInputSchema.safeParse({ label: 'box', url: 'nonsense' }).success).toBe(false)
  expect(voiceServerInputSchema.safeParse({ label: '', url: 'https://example.test' }).success).toBe(false)
  expect(voiceServerInputSchema.safeParse({ label: 'a'.repeat(40), url: 'https://example.test' }).success).toBe(true)
  expect(voiceServerInputSchema.safeParse({ label: 'a'.repeat(41), url: 'https://example.test' }).success).toBe(false)
  expect(voiceServerInputSchema.safeParse({ label: 'box', url: 'https://example.test', apiKey: 'k'.repeat(201) }).success).toBe(false)
})

test('server view and config view', () => {
  const server = { id: 's1', label: 'box', url: 'https://example.test', keyHint: null }
  expect(voiceServerViewSchema.safeParse(server).success).toBe(true)
  expect(voiceServerViewSchema.safeParse({ ...server, keyHint: '••••abcd' }).success).toBe(true)
  expect(voiceConfigViewSchema.safeParse({ servers: [server], language: 'auto', prompt: '' }).success).toBe(true)
  expect(voiceConfigViewSchema.safeParse({ servers: [server], language: 'tr', prompt: 'x'.repeat(1000) }).success).toBe(true)
  expect(voiceConfigViewSchema.safeParse({ servers: [server], language: 'tr', prompt: 'x'.repeat(1001) }).success).toBe(false)
  expect(voiceConfigViewSchema.safeParse({ servers: [server], language: 'TR', prompt: '' }).success).toBe(false)
  expect(voiceConfigViewSchema.safeParse({ servers: [server], language: 'tur', prompt: '' }).success).toBe(false)
})

test('config patch is partial', () => {
  expect(voiceConfigPatchSchema.safeParse({}).success).toBe(true)
  expect(voiceConfigPatchSchema.safeParse({ language: 'en', prompt: 'p', order: ['a', 'b'] }).success).toBe(true)
  expect(voiceConfigPatchSchema.safeParse({ language: 'english' }).success).toBe(false)
  expect(voiceConfigPatchSchema.safeParse({ order: [1] }).success).toBe(false)
})

test('result and status', () => {
  expect(voiceResultSchema.safeParse({ text: 'hi', server: 'box', fallback: false, ms: 120 }).success).toBe(true)
  expect(voiceResultSchema.safeParse({ text: 'hi', server: 'box', fallback: false }).success).toBe(false)
  expect(voiceStatusSchema.safeParse({ enabled: true }).success).toBe(true)
  expect(voiceStatusSchema.safeParse({}).success).toBe(false)
})
