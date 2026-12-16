import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, setDefaultTimeout } from 'bun:test'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { cleanupDirs } from '../../packages/agent/test/support/sessions'
import { git, repos } from './git'
import { world } from './support'

setDefaultTimeout(30_000)

eachStore('a terminal sync on the other machine takes over the newest work, a refused choice keeps the local tree', async (env) => {
  const r = await repos()
  const wt = join(r.root, 'srv-demo-wt')
  await git(r.srv, 'worktree', 'add', '-q', '--detach', wt)
  const w = await world(env, { config: { syncTimeoutSeconds: 20 } })
  try {
    const mac = await w.agent('MacBook', { favorites: [{ label: 'demo', path: r.mac, repo: r.remote }] })
    const srv = await w.agent('Server', { favorites: [{ label: 'demo', path: r.srv, repo: r.remote }] })
    const { base } = await w.openSession(mac, 't1', r.mac)
    await mac.hook({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'work' })
    await until(async () => (await w.adapter.ctx?.dashboard())?.machines.filter((m) => m.online).length === 2)
    await Bun.sleep(300)
    writeFileSync(join(r.mac, 'app.txt'), 'mac work\n')

    const first = await srv.agent.core.terminalSync(wt)
    expect(first.notices?.[0]?.code).toBe('sync_pulled_detached')
    expect(readFileSync(join(wt, 'app.txt'), 'utf8')).toBe('mac work\n')

    writeFileSync(join(r.srv, 'app.txt'), 'srv local\n')
    const ask = await srv.agent.core.terminalSync(r.srv)
    expect(ask.choice?.name).toBe('MacBook')
    expect(readFileSync(join(r.srv, 'app.txt'), 'utf8')).toBe('srv local\n')
  } finally {
    await w.stop()
    cleanupDirs()
  }
})
