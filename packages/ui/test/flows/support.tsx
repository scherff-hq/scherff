import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import type { Message } from '@scherff/sdk/browser'
import { applyEvent } from '@scherff/client'
import { controlRig, flush } from '../control/support'
import type { ControlRig } from '../control/support'
import { message, ulid } from '../support'

export { CAPS, CLAUDE, controlRig, dashboard, flush, machines } from '../control/support'
export type { ControlRig } from '../control/support'

const CHOICES = '[data-testid=choice],[data-testid=folder-choice]'
const DETAILS = ['ns-name', 'ns-group', 'ns-group-search']

export function openRow(rig: ControlRig, id: string): void {
  if (rig.all(id).length > 0) return
  const toggle = `${DETAILS.includes(id) ? 'ns-details' : id}-toggle`
  if (rig.all(toggle).length > 0) rig.press(toggle)
}

function choices(rig: ControlRig, group: string): Element[] {
  openRow(rig, group)
  return [...rig.one(group).querySelectorAll(CHOICES)]
}

export function chip(rig: ControlRig, group: string, id: string): void {
  const found = choices(rig, group).find((node) => node.getAttribute('data-id') === id)
  if (found === undefined) throw new Error(`no ${id} in ${group}`)
  rig.press(found as HTMLElement)
}

export function chipTexts(rig: ControlRig, group: string): (string | null)[] {
  return choices(rig, group).map((node) => node.textContent)
}

export function chipOn(rig: ControlRig, group: string): string | null | undefined {
  return choices(rig, group)
    .find((node) => node.getAttribute('data-on') === 'true')
    ?.getAttribute('data-id')
}

export const valueOf = (rig: ControlRig, id: string): string => rig.text(`${id}-value`)

export const offered = (rig: ControlRig, id: string): boolean => rig.all(`${id}-row`).length > 0

export function type(rig: ControlRig, id: string, text: string): void {
  openRow(rig, id)
  act(() => {
    fireEvent.change(rig.one(id), { target: { value: text } })
  })
}

export function key(rig: ControlRig, target: string | HTMLElement, name: string, extra: { shiftKey?: boolean } = {}): void {
  if (typeof target === 'string') openRow(rig, target)
  act(() => {
    fireEvent.keyDown(typeof target === 'string' ? rig.one(target) : target, { key: name, ...extra })
  })
}

export function focus(rig: ControlRig, id: string): void {
  openRow(rig, id)
  act(() => {
    fireEvent.focus(rig.one(id))
  })
}

export const quotaRig = (options: Parameters<typeof controlRig>[0] = {}) => controlRig({ section: 'quota', ...options })

export async function addAccount(rig: ControlRig, machine = 'm1', provider?: string): Promise<void> {
  rig.press('accounts-add')
  await flush()
  chip(rig, 'aa-machine', machine)
  if (provider !== undefined) chip(rig, 'aa-provider', provider)
  rig.press('aa-continue')
  await flush()
}

export async function opened(options: Parameters<typeof controlRig>[0] = {}): Promise<ControlRig> {
  const rig = await controlRig(options)
  rig.press('ctl-new')
  await flush()
  return rig
}

const CONTROL = ulid(2)

export function card(n: number, url: string, cancel: boolean, provider = cancel ? 'claude' : 'gemini'): Message {
  return message(n, CONTROL, {
    author: { kind: 'system' },
    blocks: [
      { type: 'notice', code: 'login_link', params: { url, provider } },
      { type: 'notice', code: 'paste_code' },
    ],
    actions: cancel
      ? [
          [
            {
              id: ulid(900 + n),
              action: { type: 'account.loginCancel', machineId: 'm1', provider: 'claude', key: 'k1' },
              label: { code: 'button_login_cancel' },
            },
          ],
        ]
      : [],
  })
}

export function deliver(rig: ControlRig, item: Message, type: 'message.created' | 'message.updated' = 'message.created'): void {
  act(() => {
    applyEvent(rig.state, { type, seq: rig.state.seq + 1, message: item } as never)
  })
}
