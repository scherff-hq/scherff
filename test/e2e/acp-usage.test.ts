import { expect, setDefaultTimeout } from 'bun:test'
import { readFileSync } from 'node:fs'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { withGemini } from './acp-support'

setDefaultTimeout(30_000)

const AGY_USAGE = readFileSync(new URL('../../packages/agent/test/fixtures/agy-usage.json', import.meta.url), 'utf8')

const probe = (cmd: string[]) => Promise.resolve(cmd[0] === 'agy' ? { code: 0, out: AGY_USAGE } : { code: 1, out: '' })

eachStore('the dashboard shows the gemini default row with its limit', async (env) => {
  const options = {
    provider: { usage: { cmd: ['agy', 'usage', '--json'], format: 'antigravity' } },
    runtime: { acpUsageExec: probe },
  }
  await withGemini(env, {}, options, async (gem) => {
    const usageOf = async () => (await gem.w.adapter.ctx?.dashboard())?.machines[0]?.accounts.gemini?.[0]?.usage
    await until(async () => (await usageOf()) !== undefined)
    expect((await usageOf())?.limits?.[0]?.label).toBe('Gemini Models')
  })
})
