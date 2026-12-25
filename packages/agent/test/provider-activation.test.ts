import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import type { Exec } from '../src/index'
import { agentExec, bridge, runAgent, type RunningAgent } from './support/agent-run'
import { startHubDouble, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs, tempDir } from './support/sessions'

const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  cleanupDirs()
})

const SCRIPT_URL = 'https://antigravity.google/cli/install.sh'

async function fresh() {
  const h: HubDouble = startHubDouble()
  cleanups.push(() => {
    h.stop()
  })
  const userHome = tempDir('sh-act-user-')
  mkdirSync(join(userHome, '.local', 'bin'), { recursive: true })
  writeFileSync(join(userHome, '.local', 'bin', 'claude'), '#!/bin/sh\n', { mode: 0o755 })
  const urls: string[] = []
  const usageCalls: string[][] = []
  const exec: Exec = (cmd, options) => {
    if (cmd[0] === 'bash') {
      const bin = join(options?.env?.HOME ?? userHome, '.local', 'bin')
      mkdirSync(bin, { recursive: true })
      writeFileSync(join(bin, 'agy'), '#!/bin/sh\n')
      chmodSync(join(bin, 'agy'), 0o755)
      return Promise.resolve({ code: 0, out: '' })
    }
    return agentExec(cmd, options)
  }
  const run: RunningAgent = await runAgent(h, {
    runtime: {
      exec,
      userHome,
      fetch: (url) => {
        urls.push(url)
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('#!/bin/bash\n') })
      },
      acpUsageExec: (cmd) => {
        usageCalls.push(cmd)
        return Promise.resolve({ code: 1, out: 'Error: Please sign in to view account usage.' })
      },
    },
  })
  cleanups.push(() => run.stop())
  await waitFor(() => h.connections[0]?.of('hello').length === 1)
  const conn = h.connections[0]
  if (conn === undefined) throw new Error('no connection')
  return { h, conn, run, userHome, urls, usageCalls }
}

const CODEX = { id: 'codex', label: 'Codex' }

const send = (conn: { send(msg: object): void }, requestId: string, name: string, args: object) => {
  conn.send({ type: 'command', requestId, name, args })
}

const resultOf = (conn: { of(type: 'result'): { requestId: string; ok: boolean; error?: { code: string } }[] }, id: string) =>
  conn.of('result').find((m) => m.requestId === id)

describe('installing a provider into a running agent', () => {
  test('a machine without the binary offers Gemini, installs it on request and everything sees it without a restart', async () => {
    const { conn, run, userHome, urls, usageCalls } = await fresh()
    const hello = conn.of('hello')[0]
    expect(hello?.providers.map((p) => p.id)).toEqual(['claude'])
    expect(hello?.installable).toEqual([{ id: 'gemini', label: 'Gemini' }, CODEX])
    const live = await bridge(run.home, 'tag-live')
    await waitFor(() => conn.of('sessionEvent').length > 0)
    send(conn, 'p0', 'providerLogin', { provider: 'gemini' })
    await waitFor(() => resultOf(conn, 'p0') !== undefined)
    expect(resultOf(conn, 'p0')?.error?.code).toBe('provider_unknown')
    send(conn, 'p1', 'pastSessions', { cwd: '/x/demo', provider: 'gemini' })
    await waitFor(() => resultOf(conn, 'p1') !== undefined)
    expect(resultOf(conn, 'p1')?.error?.code).toBe('provider_unknown')

    send(conn, 'i1', 'providerInstall', { provider: 'gemini' })
    await waitFor(() => resultOf(conn, 'i1') !== undefined)
    expect(resultOf(conn, 'i1')?.ok).toBe(true)
    expect(urls).toEqual([SCRIPT_URL])

    const update = conn.of('accounts').find((m) => m.providers !== undefined)
    expect(update?.providers?.map((p) => p.id)).toEqual(['claude', 'gemini'])
    expect(update?.installable).toEqual([CODEX])
    expect(update?.providerAccounts).toMatchObject([{ provider: 'gemini', id: 'default', isDefault: true }])

    await waitFor(() => usageCalls.length > 0)
    expect(usageCalls[0]).toEqual([join(userHome, '.local', 'bin', 'agy'), 'usage', '--json'])
    await waitFor(
      () =>
        conn
          .of('usage')
          .at(-1)
          ?.providerEntries?.some((e) => e.provider === 'gemini') === true,
    )

    send(conn, 'p2', 'pastSessions', { cwd: '/x/demo', provider: 'gemini' })
    await waitFor(() => resultOf(conn, 'p2') !== undefined)
    expect(resultOf(conn, 'p2')?.ok).toBe(true)
    send(conn, 'p3', 'providerLogin', { provider: 'gemini' })
    await waitFor(() => resultOf(conn, 'p3') !== undefined)
    expect(resultOf(conn, 'p3')?.error?.code).not.toBe('provider_unknown')

    send(conn, 'in', 'inbound', { tag: 'tag-live', text: 'still here' })
    await waitFor(() => live.received.length > 0)
    expect(live.received[0]).toEqual({ type: 'inbound', text: 'still here' })
  })

  test('a second request after the install is a harmless no-op that announces again', async () => {
    const { conn, urls } = await fresh()
    send(conn, 'i1', 'providerInstall', { provider: 'gemini' })
    await waitFor(() => resultOf(conn, 'i1') !== undefined)
    send(conn, 'i2', 'providerInstall', { provider: 'gemini' })
    await waitFor(() => resultOf(conn, 'i2') !== undefined)
    expect(resultOf(conn, 'i2')?.ok).toBe(true)
    expect(urls).toHaveLength(1)
  })

  test('an unknown id is refused as not installable', async () => {
    const { conn, urls } = await fresh()
    send(conn, 'i1', 'providerInstall', { provider: 'nope' })
    await waitFor(() => resultOf(conn, 'i1') !== undefined)
    expect(resultOf(conn, 'i1')?.error?.code).toBe('provider_not_installable')
    expect(urls).toEqual([])
  })
})
