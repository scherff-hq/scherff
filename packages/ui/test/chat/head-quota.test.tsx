import { afterEach, expect, test } from 'bun:test'
import { act, cleanup } from '@testing-library/react'
import { applyEvent } from '@scherff/client'
import { dashboard, machines, session } from '../control/support'
import { chatRig, CONV } from './support'

afterEach(cleanup)

function show(rig: ReturnType<typeof chatRig>, account: string): void {
  act(() => {
    applyEvent(rig.state, {
      type: 'dashboard.updated',
      seq: 9,
      at: 1,
      state: dashboard({ machines: machines(), sessions: [session(CONV, { machineId: 'm1', provider: 'claude', account })] }),
    } as never)
  })
}

test('the chat header shows the quota of the account of the session and drops it when it is unknown', async () => {
  const rig = chatRig()
  await rig.open(CONV)
  expect(rig.view.queryByTestId('chat-quota')).toBeNull()
  show(rig, 'main@x')
  const bars = [...rig.view.getByTestId('chat-quota').querySelectorAll('[data-testid=chat-quota-bar]')]
  expect(bars.map((bar) => [bar.getAttribute('data-kind'), bar.textContent])).toEqual([
    ['session', '5 h42%'],
    ['weekly', 'week7%'],
  ])
  show(rig, 'work@x')
  expect(rig.view.queryByTestId('chat-quota')).toBeNull()
})
