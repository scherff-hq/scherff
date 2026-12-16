import { describe, expect, test } from 'bun:test'
import { SOCKET_PATH_MAX_BYTES, localEndpoint } from '../src/index'

const SOCKET_FILE = '/daemon.sock'

function dirOfLength(total: number): string {
  return '/' + 'd'.repeat(total - SOCKET_FILE.length - 1)
}

describe('localEndpoint', () => {
  test('builds the socket and urls for a normal home', () => {
    const e = localEndpoint('/h/scherff')
    expect(e.socketPath).toBe('/h/scherff/daemon.sock')
    expect(e.bridgeUrl).toBe('ws+unix:///h/scherff/daemon.sock:/bridge')
  })

  test('accepts the longest socket path a unix socket can hold', () => {
    const dir = dirOfLength(SOCKET_PATH_MAX_BYTES - 1)
    expect(localEndpoint(dir).socketPath.length).toBe(SOCKET_PATH_MAX_BYTES - 1)
  })

  test('refuses a home whose socket path does not fit with a clear message', () => {
    const dir = dirOfLength(SOCKET_PATH_MAX_BYTES)
    expect(() => localEndpoint(dir)).toThrow(/too long for a unix socket/)
    expect(() => localEndpoint(dir)).toThrow(dir)
  })

  test('counts bytes, not characters', () => {
    const dir = '/' + 'ş'.repeat(50)
    expect(() => localEndpoint(dir)).toThrow(/too long/)
  })
})
