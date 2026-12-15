import { describe, expect, test } from 'bun:test'
import type { InstallableProvider, ProviderInfo } from '@scherff/protocol'
import { AgentFailure, type AgentAcp } from '../src/index'
import { command, dataOf, errorOf, first, ofType, setup, tick } from './support/core'

const GEMINI: InstallableProvider = { id: 'gemini', label: 'Gemini' }

function installer(installed: string[] = [], fail?: Error) {
  let installable: InstallableProvider[] = [GEMINI]
  return {
    install: (id: string) => {
      installed.push(id)
      if (fail) return Promise.reject(fail)
      installable = []
      return Promise.resolve()
    },
    installable: () => installable,
  }
}

describe('provider install in the core', () => {
  test('hello lists what can be installed, and says nothing when there is no installer', () => {
    expect(setup({ providerInstaller: installer() }).core.hello().installable).toEqual([GEMINI])
    expect('installable' in setup().core.hello()).toBe(false)
  })

  test('providerInstall asks the installer for that provider only', async () => {
    const installed: string[] = []
    const s = setup({ providerInstaller: installer(installed) })
    expect(dataOf(await command(s, 'providerInstall', { provider: 'gemini' }))).toBeUndefined()
    expect(installed).toEqual(['gemini'])
  })

  test('a failure keeps its code and reason', async () => {
    const failure = new AgentFailure('provider_install_failed', { provider: 'Gemini', machine: 'MacBook' }, 'exit 3')
    const s = setup({ providerInstaller: { install: () => Promise.reject(failure), installable: () => [GEMINI] } })
    const error = errorOf(await command(s, 'providerInstall', { provider: 'gemini' }))
    expect(error).toEqual({ code: 'provider_install_failed', params: { provider: 'Gemini', machine: 'MacBook' }, detail: 'exit 3' })
  })

  test('an agent without an installer answers not_implemented', async () => {
    expect(errorOf(await command(setup(), 'providerInstall', { provider: 'gemini' })).code).toBe('not_implemented')
  })

  test('announcing providers sends the current providers and installable list in an accounts message and refreshes usage', async () => {
    const listed: ProviderInfo[] = []
    const refreshed: number[] = []
    const inst = installer()
    const acp = {
      providers: () => listed,
    } as unknown as AgentAcp
    const s = setup({
      providerInstaller: inst,
      acp,
      onAccountsChanged: () => {
        refreshed.push(1)
      },
    })
    await inst.install('gemini')
    listed.push({
      id: 'gemini',
      label: 'Gemini',
      capabilities: {
        accounts: true,
        usage: true,
        context: true,
        handoff: false,
        rollover: false,
        compact: false,
        terminal: false,
        activity: true,
        resume: true,
        pastSessions: true,
        subagents: false,
        login: true,
      },
    })
    s.core.onProvidersChanged()
    await tick()
    const message = ofType(s.received, 'accounts').at(-1)
    expect(message?.providers?.map((p) => p.id)).toEqual(['claude', 'gemini'])
    expect(message?.installable).toEqual([])
    expect(message?.accounts).toHaveLength(2)
    expect(refreshed).toHaveLength(1)
    expect(first(s.received, 'accounts')).toBeDefined()
  })
})
