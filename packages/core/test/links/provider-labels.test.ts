import { expect } from 'bun:test'
import { ProviderLabels } from '../../src/links/provider-labels'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'

const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: CLAUDE_PROVIDER.capabilities }

eachStore('a remembered label survives opening the labels again on the same store', async (env) => {
  const store = await env.open()
  const first = await ProviderLabels.load(store.settings)
  await first.remember('mac', [GEMINI])
  const second = await ProviderLabels.load(store.settings)
  expect(second.labelOf('mac', 'gemini')).toBe('Gemini CLI')
  expect(second.labelsOf('mac')).toEqual({ gemini: 'Gemini CLI' })
  expect(second.labelOf('mac', 'other')).toBeUndefined()
  expect(second.labelOf('srv', 'gemini')).toBeUndefined()
})

eachStore('a newer label replaces the older one and broken stored data is ignored', async (env) => {
  const store = await env.open()
  const labels = await ProviderLabels.load(store.settings)
  await labels.remember('mac', [GEMINI])
  await labels.remember('mac', [{ ...GEMINI, label: 'Gemini' }])
  expect((await ProviderLabels.load(store.settings)).labelOf('mac', 'gemini')).toBe('Gemini')
  await store.settings.set('provider.labels', '{broken')
  expect((await ProviderLabels.load(store.settings)).labelsOf('mac')).toEqual({})
})
