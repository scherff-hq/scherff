import { describe, expect, test } from 'bun:test'
import { pluginContractCases } from '@scherff/sdk/testing'
import type { ContractTarget } from '@scherff/sdk/testing'
import { live } from '../control/support'
import { FakePlugin } from '../support/fake-plugin'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'
import { hostRig } from './support'

async function targetOf(env: StoreEnv): Promise<{ target: ContractTarget; stop: () => Promise<void> }> {
  const r = await hostRig(env)
  const plugin = new FakePlugin('sample')
  await r.host.start([], [plugin])
  const outcome: { current: 'starts' | 'times_out' } = { current: 'starts' }
  await r.up('mac', {
    handlers: {
      launch: () => {
        if (outcome.current === 'starts') {
          setTimeout(() => {
            r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('n1', { cwd: '/w/new' }) } })
          }, 10)
        }
        return { tag: 'n1' }
      },
    },
  })
  const control = await r.control.chat.conversationId()
  const other = await r.records.openConversation({ kind: 'plugin', title: 'Foreign', plugin: 'other' })
  const sessionConversation = await r.records.openConversation({ kind: 'session', title: 'Session' })
  const otherMessage = await r.records.createMessage({
    conversationId: other.id,
    author: { kind: 'plugin', plugin: 'other' },
    blocks: [{ type: 'markdown', text: 'x' }],
  })
  const sessionMessage = await r.records.createMessage({
    conversationId: sessionConversation.id,
    author: { kind: 'system' },
    blocks: [{ type: 'markdown', text: 'x' }],
  })
  const agent = r.agents.mac
  if (agent === undefined) throw new Error('no agent')
  return {
    stop: () => r.host.stop(),
    target: {
      handle: plugin.handle,
      pluginId: 'sample',
      machineId: 'mac',
      invoke: (kind, payload, pluginId) => r.perform(pluginId ?? 'sample', kind, payload),
      agentSays: (machineId, kind, payload) => {
        r.agents[machineId]?.send({ type: 'plugin', plugin: 'sample', kind, payload })
        return Promise.resolve()
      },
      agentReceived: (machineId) =>
        (r.agents[machineId]?.received ?? [])
          .filter((m) => (m as { type: string }).type === 'plugin')
          .map((m) => ({ kind: (m as { kind: string }).kind, payload: (m as { payload: unknown }).payload })),
      buttons: async () => (await r.backend.dashboard()).plugins,
      messageOf: (id) => r.store.messages.get(id),
      conversationOf: (id) => r.store.conversations.get(id),
      sessions: {
        offlineMachineId: 'srv',
        unknownMachineId: 'nowhere',
        cwd: '/w/new',
        arrange: (next) => {
          outcome.current = next
        },
        launches: () => r.commands('mac', 'launch').length,
        delivered: () => r.commands('mac', 'inbound').map((c) => String(c.args.text)),
      },
      controlConversationId: control,
      foreign: {
        sessionConversationId: sessionConversation.id,
        otherPluginConversationId: other.id,
        sessionMessageId: sessionMessage.id,
        otherPluginMessageId: otherMessage.id,
      },
    },
  }
}

describe('the real plugin handle follows the plugin contract', () => {
  for (const contract of pluginContractCases) {
    eachStore(contract.name, async (env) => {
      const { target, stop } = await targetOf(env)
      try {
        await contract.run(target)
      } finally {
        await stop()
      }
    })
  }
  test('the contract has cases', () => {
    expect(pluginContractCases.length).toBeGreaterThan(8)
  })
})
