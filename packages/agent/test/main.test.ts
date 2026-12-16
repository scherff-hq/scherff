import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { PROTOCOL_VERSION } from '@scherff/protocol'
import { fetchHubState, localEndpoint } from '../src/index'
import { startHubDouble, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs, shortDir, tempDir } from './support/sessions'

const BIN = join(import.meta.dir, '..', 'bin', 'scherff-agent.ts')

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
  cleanupDirs()
})

function fakeTools(): string {
  const dir = tempDir()
  const claude = join(dir, 'claude')
  writeFileSync(claude, '#!/bin/sh\necho \'{"loggedIn":true,"email":"me@example.com"}\'\n')
  const tmux = join(dir, 'tmux')
  writeFileSync(tmux, '#!/bin/sh\nexit 1\n')
  chmodSync(claude, 0o755)
  chmodSync(tmux, 0o755)
  return dir
}

function spawnAgent(home: string, extraEnv: Record<string, string> = {}) {
  const proc = Bun.spawn([process.execPath, BIN], {
    env: { PATH: `${fakeTools()}:/usr/bin:/bin`, SCHERFF_DIR: home, HOME: tempDir(), LANG: 'en_US.UTF-8', ...extraEnv },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  cleanups.push(() => {
    proc.kill('SIGKILL')
  })
  return proc
}

function writeConfig(home: string, hub: HubDouble): void {
  const config = { hubUrl: hub.url, machineId: 'laptop', token: 'secret', name: 'Laptop', favorites: [{ label: 'demo', path: '/x/demo' }] }
  writeFileSync(join(home, 'agent.json'), JSON.stringify(config), { mode: 0o600 })
}

describe('scherff-agent binary', () => {
  test('starts from SCHERFF_DIR, announces itself to the hub and stops cleanly on SIGTERM', async () => {
    const hub = startHubDouble()
    cleanups.push(() => {
      hub.stop()
    })
    const home = shortDir()
    writeConfig(home, hub)
    const proc = spawnAgent(home)
    await waitFor(() => hub.connections.length === 1)
    await waitFor(() => hub.connections[0]?.of('hello').length === 1)
    const hello = hub.connections[0]?.of('hello')[0]
    expect(hello).toMatchObject({ protocol: PROTOCOL_VERSION, machineId: 'laptop', name: 'Laptop', favorites: [{ label: 'demo', path: '/x/demo' }] })
    const health = await fetch(localEndpoint(home).healthUrl, { unix: localEndpoint(home).socketPath })
    expect(await health.text()).toBe('ok')
    proc.kill('SIGTERM')
    expect(await proc.exited).toBe(0)
    expect(await fetch(localEndpoint(home).healthUrl, { unix: localEndpoint(home).socketPath }).catch(() => undefined)).toBeUndefined()
  })

  test('the local api reports the hub connection and the last error', async () => {
    const hub = startHubDouble()
    cleanups.push(() => {
      hub.stop()
    })
    const home = shortDir()
    writeConfig(home, hub)
    spawnAgent(home)
    const { socketPath } = localEndpoint(home)
    await waitFor(() => hub.connections[0]?.of('hello').length === 1)
    expect(await fetchHubState(socketPath, 1000)).toEqual({ connected: true })
  })

  test('the local api reports not connected with the error when the hub refuses the agent', async () => {
    const hub = startHubDouble({ token: 'other' })
    cleanups.push(() => {
      hub.stop()
    })
    const home = shortDir()
    writeConfig(home, hub)
    spawnAgent(home)
    const { socketPath } = localEndpoint(home)
    let state: Awaited<ReturnType<typeof fetchHubState>>
    const poll = setInterval(() => {
      void fetchHubState(socketPath, 1000).then((next) => {
        state = next
      })
    }, 10)
    cleanups.push(() => {
      clearInterval(poll)
    })
    await waitFor(() => state?.lastError !== undefined)
    expect(state?.connected).toBe(false)
    expect(state?.lastError).toContain('hub connection failed')
  })

  test('a missing agent.json exits with status 1 and names the file', async () => {
    const home = shortDir()
    mkdirSync(home, { recursive: true })
    const proc = spawnAgent(home)
    expect(await proc.exited).toBe(1)
    expect(await new Response(proc.stderr).text()).toContain(`agent config missing: ${join(home, 'agent.json')}`)
    expect(readFileSync(join(home, 'daemon.log'), 'utf8')).toContain('startup')
  })
})
