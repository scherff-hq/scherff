import { conversation } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'
import type { DashboardState } from '@scherff/sdk'
import { dashboardState } from './dashboard-state'
import { waitFor } from './fake-bot'
import type { BotCall } from './fake-bot'
import { owner, tap } from './inbound-rig'
import { mirrorRig } from './mirror-rig'
import type { MirrorRig } from './mirror-rig'

export const CONTROL_THREAD = 501

export interface WizardRig extends MirrorRig {
  controlId: string
  send(update: Record<string, unknown>): Promise<void>
  press(label: string): Promise<void>
  type(text: string): Promise<void>
  buttons(): string[]
  deleted(): number[]
  bottoms(): number
}

interface Shot {
  messageId: number
  call: BotCall
}

function offsetOf(rig: MirrorRig): number {
  const value = rig.core.rigged.store.get('offset')
  return typeof value === 'number' ? value : 0
}

function keyboardOf(call: BotCall): { text: string; callback_data?: string }[][] {
  const markup = call.params.reply_markup as { inline_keyboard: { text: string; callback_data?: string }[][] } | undefined
  return markup?.inline_keyboard ?? []
}

function shots(rig: MirrorRig): Shot[] {
  const sends = rig.bot.calls.filter((call) => ['sendMessage', 'sendDocument', 'sendPhoto'].includes(call.method))
  const out: Shot[] = []
  for (const call of rig.bot.calls) {
    if (call.method === 'sendMessage') out.push({ messageId: 1001 + sends.indexOf(call), call })
    else if (call.method === 'editMessageText') out.push({ messageId: Number(call.params.message_id), call })
  }
  return out
}

export async function wizardRig(state: DashboardState = dashboardState(), prepare?: (core: FakeCore) => void): Promise<WizardRig> {
  const control = conversation(900, { kind: 'control', title: 'control' })
  const rig = await mirrorRig({}, (core) => {
    core.conversations.push(control)
    core.dashboard = state
    core.reply = (intent) => (intent.type === 'userMessage' ? { ok: true, messageId: control.id } : { ok: true })
    prepare?.(core)
  })
  await waitFor(() => rig.bot.of('pinChatMessage').length === 1, 'dashboard pinned')

  const send = async (update: Record<string, unknown>): Promise<void> => {
    const base = offsetOf(rig)
    rig.bot.push(update)
    await waitFor(() => offsetOf(rig) > base, 'update handled')
  }

  const latest = (label: string): { shot: Shot; data: string } | undefined => {
    for (const shot of shots(rig).reverse()) {
      const hit = keyboardOf(shot.call)
        .flat()
        .find((button) => button.text === label)
      if (hit?.callback_data !== undefined) return { shot, data: hit.callback_data }
    }
    return undefined
  }

  return {
    ...rig,
    controlId: control.id,
    send,
    async press(label) {
      const found = latest(label)
      if (found === undefined) throw new Error(`no button "${label}"`)
      await send(tap(found.data, { message_id: found.shot.messageId, message_thread_id: CONTROL_THREAD }))
    },
    async type(text) {
      await send(owner(CONTROL_THREAD, { text }))
    },
    buttons() {
      const last = shots(rig).at(-1)
      return last === undefined
        ? []
        : keyboardOf(last.call)
            .flat()
            .map((button) => button.text)
    },
    deleted() {
      return rig.bot.of('deleteMessage').map((call) => Number(call.params.message_id))
    },
    bottoms() {
      return rig.bot.of('pinChatMessage').length
    },
  }
}
