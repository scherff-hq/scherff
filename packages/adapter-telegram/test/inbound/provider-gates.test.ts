import { afterEach, expect, test } from 'bun:test'
import { t } from '@scherff/sdk'
import { CAPABILITIES, CLAUDE_PROVIDER, dashboardState, machineEntry, sessionEntry } from '../support/dashboard-state'
import { cleanMirrorRigs, ulid } from '../support/mirror-rig'
import { inboundRig, owner, sentText } from '../support/inbound-rig'

afterEach(cleanMirrorRigs)

const GEMINI_CAPS = { ...CAPABILITIES, accounts: false, handoff: false, compact: false, terminal: false, subagents: false }
const GEMINI = { id: 'gemini', label: 'Gemini CLI', capabilities: GEMINI_CAPS }

async function geminiRig() {
  const rig = await inboundRig()
  rig.core.dashboard = dashboardState({
    machines: [machineEntry({ providers: [CLAUDE_PROVIDER, GEMINI] })],
    sessions: [sessionEntry(1, { conversationId: ulid(1), provider: 'gemini', capabilities: GEMINI_CAPS })],
  })
  return rig
}

test.each(['/screen', '/ekran', '/agents', '/ajanlar', '! ls', '> hello'])(
  '%s on a provider without that capability answers not_supported and shows no confirm card',
  async (line) => {
    const rig = await geminiRig()
    await rig.send(owner(rig.thread, { text: line }))
    expect(rig.core.sent).toEqual([])
    expect(sentText(rig)).toEqual([t('en', 'not_supported', { provider: 'Gemini CLI' })])
    expect(rig.bot.of('sendMessage').every((call) => call.params.reply_markup === undefined)).toBe(true)
  },
)

test('the same commands still work on a Claude session', async () => {
  const rig = await inboundRig()
  rig.core.dashboard = dashboardState({ machines: [machineEntry()], sessions: [sessionEntry(1, { conversationId: ulid(1) })] })
  await rig.send(owner(rig.thread, { text: '/screen' }))
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'session.terminal', conversationId: ulid(1), screen: true } }])
})
