import { afterEach, describe, expect, test } from 'bun:test'
import { cleanRigs, pluginContractCases, pluginRig } from '../../src/testing'
import type { ContractTarget } from '../../src/testing'

afterEach(cleanRigs)

function targetOf(): ContractTarget {
  const r = pluginRig()
  return {
    handle: r.handle,
    pluginId: r.pluginId,
    machineId: 'machine-a',
    invoke: (kind, payload, plugin) => r.invoke(kind, payload, plugin),
    agentSays: (machineId, kind, payload) => {
      r.agentSays(machineId, kind, payload)
      return Promise.resolve()
    },
    agentReceived: (machineId) => r.agentSends.filter((s) => s.machineId === machineId).map((s) => ({ kind: s.kind, payload: s.payload })),
    buttons: () => Promise.resolve(r.buttons),
    messageOf: (id) => Promise.resolve(r.messages.get(id)),
    conversationOf: (id) => Promise.resolve(r.conversations.get(id)),
    sessions: {
      offlineMachineId: 'srv',
      unknownMachineId: 'nowhere',
      cwd: '/w/new',
      arrange: (outcome) => {
        r.sessions.outcome = outcome
      },
      launches: () => r.sessions.requests.length,
      delivered: () => r.sessions.delivered,
    },
    controlConversationId: r.controlConversationId,
    foreign: r.foreign,
  }
}

describe('the plugin rig follows the plugin contract', () => {
  for (const contract of pluginContractCases) {
    test(contract.name, async () => {
      await contract.run(targetOf())
    })
  }
})

test('the rig records posts, edits, deletes and agent sends', async () => {
  const r = pluginRig()
  const opened = await r.handle.conversations.open({ title: 'T' })
  const posted = await r.handle.post(opened.id, { blocks: [{ type: 'markdown', text: 'a' }], notify: false })
  if (!posted.ok) throw new Error('refused')
  await r.handle.edit(posted.messageId, { blocks: [{ type: 'markdown', text: 'b' }] })
  await r.handle.delete(posted.messageId)
  r.handle.sendAgent('machine-a', 'k', 1)
  expect(r.posts).toEqual([{ conversationId: opened.id, messageId: posted.messageId }])
  expect(r.edits).toEqual([{ messageId: posted.messageId }])
  expect(r.deletes).toEqual([posted.messageId])
  expect(r.agentSends).toEqual([{ machineId: 'machine-a', kind: 'k', payload: 1 }])
})

test('the rig records session start requests and answers as configured', async () => {
  const r = pluginRig()
  const request = { machineId: 'machine-a', cwd: '/w', name: 'n', prompt: 'p', files: [] }
  r.sessions.outcome = 'times_out'
  expect(await r.handle.startSession(request)).toEqual({ ok: false, code: 'not_ready' })
  r.sessions.outcome = 'starts'
  const started = await r.handle.startSession({ ...request, prompt: 'q' })
  expect(started.ok).toBe(true)
  expect(r.sessions.requests.map((q) => q.prompt)).toEqual(['p', 'q'])
  expect(r.sessions.delivered).toEqual(['q'])
})
