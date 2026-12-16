import { expect, test } from 'bun:test'
import { createAdapter } from '../src/index'
import { parseOptions } from '../src/options'
import { FAKE_TOKEN } from './support/fake-bot'

const valid = { token: FAKE_TOKEN, chatId: -1001234567890, ownerId: 4242 }

test('defaults fill the api base, table width and nothing personal', () => {
  expect(parseOptions(valid)).toEqual({ ...valid, apiBase: 'https://api.telegram.org', tableWidth: 36 })
})

test('optional locale and web login are kept', () => {
  const parsed = parseOptions({ ...valid, locale: 'tr', webLogin: { command: ['scherff-web', 'login-link'] }, tableWidth: 50 })
  expect(parsed.locale).toBe('tr')
  expect(parsed.webLogin).toEqual({ command: ['scherff-web', 'login-link'] })
  expect(parsed.tableWidth).toBe(50)
})

test('invalid options name the field', () => {
  const cases: [unknown, string][] = [
    [{}, 'token'],
    [{ ...valid, token: 'nope' }, 'token'],
    [{ ...valid, chatId: undefined }, 'chatId'],
    [{ ...valid, chatId: 1.5 }, 'chatId'],
    [{ ...valid, ownerId: undefined }, 'ownerId'],
    [{ ...valid, ownerId: '42' }, 'ownerId'],
    [{ ...valid, apiBase: 'not a url' }, 'apiBase'],
    [{ ...valid, tableWidth: 9 }, 'tableWidth'],
    [{ ...valid, tableWidth: 201 }, 'tableWidth'],
    [{ ...valid, locale: 'de' }, 'locale'],
    [{ ...valid, webLogin: { command: [] } }, 'webLogin'],
    [{ ...valid, webLogin: {} }, 'webLogin'],
    [{ ...valid, extra: 1 }, 'extra'],
    [null, 'options'],
  ]
  for (const [options, field] of cases) expect(() => parseOptions(options)).toThrow(field)
})

test('a rejected token or any other rejected option never echoes the token', () => {
  const attempts: unknown[] = [
    { ...valid, token: `${FAKE_TOKEN}!` },
    { ...valid, chatId: 'x' },
    { ...valid, extra: FAKE_TOKEN },
  ]
  for (const options of attempts) {
    let message = ''
    try {
      parseOptions(options)
    } catch (error) {
      message = error instanceof Error ? error.message : ''
    }
    expect(message.length).toBeGreaterThan(0)
    expect(message).not.toContain(FAKE_TOKEN)
    expect(message).not.toContain('AAFake')
  }
})

test('createAdapter validates at creation and has the id telegram', () => {
  expect(createAdapter(valid).id).toBe('telegram')
  expect(() => createAdapter({})).toThrow('token')
})
