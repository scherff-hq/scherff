import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentState } from '../src/index'

const dirs: string[] = []
const tempFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-state-'))
  dirs.push(dir)
  return join(dir, 'nested', 'state.json')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('AgentState', () => {
  test('a missing file loads empty', () => {
    expect(new AgentState(tempFile()).load()).toEqual({
      tags: {},
      cwds: {},
      activity: {},
      sessionAccounts: {},
      accountSince: {},
      lastAccounts: {},
      sessionModels: {},
      acp: {},
    })
  })

  test('save then load round-trips with mode 600', () => {
    const file = tempFile()
    const state = new AgentState(file)
    state.save({
      tags: { t: 'sid' },
      cwds: { sid: '/x' },
      activity: { t: 5 },
      sessionAccounts: { sid: 'a' },
      accountSince: {},
      lastAccounts: { m: 'a' },
      sessionModels: { sid: 'opus[high]' },
      acp: {},
    })
    expect(new AgentState(file).load()).toEqual({
      tags: { t: 'sid' },
      cwds: { sid: '/x' },
      activity: { t: 5 },
      sessionAccounts: { sid: 'a' },
      accountSince: {},
      lastAccounts: { m: 'a' },
      sessionModels: { sid: 'opus[high]' },
      acp: {},
    })
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  test('garbage and wrongly typed entries are dropped, not thrown', () => {
    const file = tempFile()
    const state = new AgentState(file)
    state.save({ tags: {}, cwds: {}, activity: {}, sessionAccounts: {}, accountSince: {}, lastAccounts: {}, sessionModels: {}, acp: {} })
    writeFileSync(file, '{broken')
    expect(state.load().tags).toEqual({})
    writeFileSync(
      file,
      JSON.stringify({ tags: { a: 'x', b: 3 }, cwds: [], activity: { a: 1, b: 'x', c: null }, sessionAccounts: 'no', lastAccounts: { m: 'a', n: 1 } }),
    )
    expect(state.load()).toEqual({
      tags: { a: 'x' },
      cwds: {},
      activity: { a: 1 },
      sessionAccounts: {},
      accountSince: {},
      lastAccounts: { m: 'a' },
      sessionModels: {},
      acp: {},
    })
  })

  test('activity is stored and cleared per tag', () => {
    const state = new AgentState(tempFile())
    expect(state.getActivity('t')).toBeUndefined()
    state.setActivity('t', 10)
    state.setActivity('u', 20)
    expect(state.getActivity('t')).toBe(10)
    state.clearActivity('t')
    expect(state.getActivity('t')).toBeUndefined()
    expect(state.getActivity('u')).toBe(20)
    state.clearActivity('missing')
  })

  test('the account of a session and the last account per machine are separate', () => {
    const state = new AgentState(tempFile())
    state.setAccountForSession('sid', 'work', 1)
    state.setLastAccount('mac', 'home')
    expect(state.accountForSession('sid')).toBe('work')
    expect(state.accountForSession('other')).toBeUndefined()
    expect(state.lastAccount('mac')).toBe('home')
    expect(state.lastAccount('pc')).toBeUndefined()
  })

  test('the time of an account change is written only when the account changes', () => {
    const state = new AgentState(tempFile())
    expect(state.accountSince('sid')).toBeUndefined()
    state.setAccountForSession('sid', 'work', 10)
    state.setAccountForSession('sid', 'work', 20)
    expect(state.accountSince('sid')).toBe(10)
    state.setAccountForSession('sid', 'home', 30)
    expect(state.accountSince('sid')).toBe(30)
    state.forgetAccount('home')
    expect(state.accountSince('sid')).toBeUndefined()
  })

  test('forgetting an account removes it everywhere and keeps the rest', () => {
    const state = new AgentState(tempFile())
    state.setAccountForSession('s1', 'gone', 1)
    state.setAccountForSession('s2', 'kept', 1)
    state.setLastAccount('m1', 'gone')
    state.setLastAccount('m2', 'kept')
    state.forgetAccount('gone')
    expect(state.accountForSession('s1')).toBeUndefined()
    expect(state.accountForSession('s2')).toBe('kept')
    expect(state.lastAccount('m1')).toBeUndefined()
    expect(state.lastAccount('m2')).toBe('kept')
  })

  test('helpers do not drop unrelated stored data', () => {
    const file = tempFile()
    const state = new AgentState(file)
    state.save({ tags: { t: 'sid' }, cwds: { sid: '/x' }, activity: {}, sessionAccounts: {}, accountSince: {}, lastAccounts: {}, sessionModels: {}, acp: {} })
    state.setActivity('t', 1)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ tags: { t: 'sid' }, cwds: { sid: '/x' }, activity: { t: 1 } })
  })
})
