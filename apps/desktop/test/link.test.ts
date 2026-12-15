import { expect, test } from 'bun:test'
import { hubName, parseDeepLink, parsePairInput, parsePairLink, socketBase } from '../src/link'

const CODE = 'a'.repeat(43)

test('a pasted pair link gives the hub address and the code', () => {
  expect(parsePairLink(`https://hub.example.test/pair#c=${CODE}`)).toEqual({ origin: 'https://hub.example.test', code: CODE })
  expect(parsePairLink(`  https://hub.example.test:8443/p/q/pair#c=${CODE}\n`)).toEqual({ origin: 'https://hub.example.test:8443/p/q', code: CODE })
})

test('plain http is accepted only for the machine itself', () => {
  expect(parsePairLink(`http://127.0.0.1:7788/pair#c=${CODE}`)).toEqual({ origin: 'http://127.0.0.1:7788', code: CODE })
  expect(parsePairLink(`http://hub.example.test/pair#c=${CODE}`)).toBeUndefined()
})

test('links without a valid code, with credentials, odd paths or too long are refused', () => {
  expect(parsePairLink('https://hub.example.test/pair#c=short')).toBeUndefined()
  expect(parsePairLink(`https://hub.example.test/pair?x=1#c=${CODE}`)).toBeUndefined()
  expect(parsePairLink(`https://user@hub.example.test/pair#c=${CODE}`)).toBeUndefined()
  expect(parsePairLink(`https://hub.example.test/../pair#c=${CODE}`)).toBeUndefined()
  expect(parsePairLink(`scherff://pair?hub=x&code=${CODE}`)).toBeUndefined()
  expect(parsePairLink(`https://hub.example.test/${'a'.repeat(3000)}/pair#c=${CODE}`)).toBeUndefined()
})

test('the socket base follows the http scheme', () => {
  expect(socketBase('https://hub.example.test/p')).toBe('wss://hub.example.test/p')
  expect(socketBase('http://127.0.0.1:7788')).toBe('ws://127.0.0.1:7788')
})

test('a scherff deep link gives the same target as the pasted link', () => {
  const hub = encodeURIComponent('https://hub.example.test:8443/p/')
  expect(parseDeepLink(`scherff://pair?hub=${hub}&code=${CODE}`)).toEqual({ origin: 'https://hub.example.test:8443/p', code: CODE })
  expect(parsePairInput(`scherff://pair?code=${CODE}&hub=${encodeURIComponent('https://hub.example.test')}`)).toEqual({
    origin: 'https://hub.example.test',
    code: CODE,
  })
  expect(parsePairInput(`https://hub.example.test/pair#c=${CODE}`)).toEqual({ origin: 'https://hub.example.test', code: CODE })
})

test('deep links with extra fields, a bad code or a plain http hub are refused', () => {
  const hub = encodeURIComponent('https://hub.example.test')
  expect(parseDeepLink(`scherff://pair?hub=${hub}&code=${CODE}&x=1`)).toBeUndefined()
  expect(parseDeepLink(`scherff://pair?hub=${hub}&code=short`)).toBeUndefined()
  expect(parseDeepLink(`scherff://pair?hub=${encodeURIComponent('http://hub.example.test')}&code=${CODE}`)).toBeUndefined()
  expect(parseDeepLink(`scherff://pair?hub=${encodeURIComponent('https://user@hub.example.test')}&code=${CODE}`)).toBeUndefined()
  expect(parseDeepLink(`scherff://other?hub=${hub}&code=${CODE}`)).toBeUndefined()
})

test('the hub name drops the scheme', () => {
  expect(hubName('https://hub.example.test/p')).toBe('hub.example.test/p')
})
