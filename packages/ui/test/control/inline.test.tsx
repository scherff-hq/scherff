import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { applyEvent, en, select, setUiLocale } from '@scherff/client'
import { controlRig as baseRig, dashboard, flush, session, ulid, openMore } from './support'

const controlRig = (options: Parameters<typeof baseRig>[0] = {}) => baseRig({ section: 'sessions', ...options })

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

test('the control button opens the santral above the open conversation and the same button closes it', async () => {
  const rig = await controlRig({ open: false })
  rig.update(() => {
    select(rig.state, ulid(1))
  })
  await flush()
  expect(rig.all('control').length).toBe(0)
  rig.press('ctl-open')
  await flush()
  expect(rig.view.container.querySelectorAll('[data-testid=santral] [data-testid=control]').length).toBe(1)
  await rig.show('sessions')
  expect(rig.all('session').length).toBe(1)
  expect(rig.state.current).toBe(ulid(1))
  expect(rig.one('ctl-open').getAttribute('aria-pressed')).toBe('true')
  rig.press('ctl-open')
  expect(rig.all('santral').length).toBe(0)
  expect(rig.state.current).toBe(ulid(1))
  expect(rig.one('ctl-open').getAttribute('aria-pressed')).toBe('false')
})

test('leaving for another conversation takes the santral away', async () => {
  const rig = await controlRig()
  rig.update(() => {
    select(rig.state, ulid(1))
  })
  await flush()
  expect(rig.all('santral').length).toBe(0)
  expect(rig.one('ctl-open').getAttribute('aria-pressed')).toBe('false')
})

test('a dashboard update repaints the inline dashboard', async () => {
  const rig = await controlRig()
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 5, state: dashboard({ sessions: [session(1), session(3, { title: 'Third' })] }) } as never)
  })
  expect(rig.all('session').length).toBe(2)
})

test('without a control conversation the control button is hidden', async () => {
  const rig = await controlRig({ open: false, withoutControl: true })
  expect(rig.one('ctl-open').getAttribute('aria-hidden')).toBe('true')
  expect(rig.all('qdot').length).toBe(0)
})

test('a session row offers its compact action next to close', async () => {
  const rig = await controlRig()
  openMore(rig, rig.one('session-row'))
  expect([...rig.one('session-buttons').querySelectorAll('[role=button]')].map((el) => el.textContent)).toEqual([en['head.compact'], t('en', 'button_stop')])
})

test('the sidebar shortcut opens the new session dialog without leaving the conversation', async () => {
  const rig = await controlRig({ open: false, sidebar: true })
  rig.update(() => {
    select(rig.state, ulid(1))
  })
  await flush()
  rig.press('newsession')
  await flush()
  expect(rig.all('newses').length).toBe(1)
  expect(rig.all('santral').length).toBe(0)
  expect(rig.state.current).toBe(ulid(1))
})
