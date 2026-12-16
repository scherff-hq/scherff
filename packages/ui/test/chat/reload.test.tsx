import { expect, test } from 'bun:test'
import { applyBoot } from '@scherff/client'
import { motion } from '../../src/theme/motion'
import { act, chatRig, CONV, conversation, flush, message, ulid } from './support'

test('a hub resync keeps the open conversation on screen while its messages load again', async () => {
  const history = Array.from({ length: 5 }, (_, i) => message(i + 1, ulid(CONV), { createdAt: Date.UTC(2026, 11, 1, 8, 0, i) }))
  const rig = chatRig({ history: { 1: history } })
  await rig.open(CONV)
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, motion.revealMs + 50)))
  const states: string[] = []
  const sample = (): void => {
    const label = rig.view.queryAllByTestId('bubble-skeleton').length > 0 ? 'skeleton' : `messages:${String(rig.view.queryAllByTestId('message').length)}`
    if (states.at(-1) !== label) states.push(label)
  }
  const observer = new MutationObserver(sample)
  observer.observe(rig.view.container, { subtree: true, childList: true, attributes: true })
  sample()
  act(() => {
    applyBoot(rig.state, {
      conversations: [conversation(1), conversation(2)],
      readState: [],
      lastMessages: [],
      seq: 5,
      dashboard: rig.state.dashboard,
      prefs: rig.state.prefs,
      folders: rig.state.folders,
      placements: rig.state.placements,
      quotaWaitMs: 0,
      locale: 'en',
      user: { locale: 'en' },
    } as never)
  })
  sample()
  await flush()
  sample()
  observer.disconnect()
  expect(states).toEqual(['messages:5'])
})
