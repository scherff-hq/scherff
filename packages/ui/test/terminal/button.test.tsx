import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent } from '@testing-library/react'
import { act } from 'react'
import { en, setUiLocale } from '@scherff/client'
import { chatRig, CONV } from '../chat/support'
import { liveEntry } from '../list/support'
import { bootPayload, flush } from '../support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const withCapability = (terminal: boolean, activity?: boolean) => {
  const entry = liveEntry(CONV)
  return {
    ...bootPayload().dashboard,
    sessions: [{ ...entry, capabilities: { ...entry.capabilities, terminal, ...(activity === undefined ? {} : { activity }) } }],
  }
}

test('the header shows the terminal button for a session with the terminal or activity capability and opens the terminal on it', async () => {
  const rig = chatRig({ dashboard: withCapability(true) })
  await rig.open(CONV)
  const button = rig.view.getByTestId('head-terminal')
  expect(button.getAttribute('aria-label')).toBe(en['head.terminal'])
  act(() => {
    fireEvent.click(button)
  })
  await flush()
  expect(rig.session.terminal.current()).toBe(rig.session.state.current)
})

test('the header has no terminal button without the terminal or activity capability and shows it for activity alone', async () => {
  const none = chatRig({ dashboard: withCapability(false) })
  await none.open(CONV)
  expect(none.view.queryByTestId('head-terminal')).toBeNull()
  cleanup()
  const activity = chatRig({ dashboard: withCapability(false, true) })
  await activity.open(CONV)
  expect(activity.view.queryByTestId('head-terminal')).not.toBeNull()
})
