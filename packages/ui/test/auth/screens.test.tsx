import { afterEach, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { Keyboard } from 'react-native'
import { en, setUiLocale, tr } from '@scherff/client'
import { ConfirmScreen, OutdatedScreen, PairScreen, RevokedScreen, pairErrorText, TOUCH_MIN } from '../../src/auth/PairScreens'
import type { ConfirmView } from '../../src/auth/PairScreens'
import { must } from '../list/support'
import { renderUi } from '../render'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

function type(input: HTMLElement, value: string): void {
  act(() => {
    fireEvent.change(input, { target: { value } })
  })
}

function view(extra: Partial<ConfirmView> = {}): ConfirmView {
  return { pending: { hub: 'hub.example.test' }, badLink: false, current: undefined, error: undefined, working: false, ...extra }
}

test('the pair screen asks for a link, keeps Continue off while the field is empty and hands the text over on Continue', () => {
  const sent: string[] = []
  const rig = renderUi(<PairScreen onSubmit={(text) => (sent.push(text), true)} />)
  expect(rig.container.textContent).toContain(en['app.pair_title'])
  expect(rig.container.textContent).toContain(en['app.pair_hint'])
  expect(rig.container.textContent).toContain(en['app.pair_field'])
  expect(rig.getByTestId('pair-continue').getAttribute('aria-disabled')).toBe('true')
  type(rig.getByTestId('pair-field'), ' scherff://pair?x ')
  expect(rig.getByTestId('pair-continue').getAttribute('aria-disabled')).not.toBe('true')
  act(() => {
    fireEvent.click(rig.getByTestId('pair-continue'))
  })
  expect(sent).toEqual([' scherff://pair?x '])
  expect(rig.queryByRole('alert')).toBeNull()
})

test('the pair screen offers a scan button only when the host can scan and it calls the host', () => {
  const plain = renderUi(<PairScreen onSubmit={() => true} />)
  expect(plain.queryByTestId('pair-scan')).toBeNull()
  cleanup()
  let scans = 0
  const rig = renderUi(
    <PairScreen
      onSubmit={() => true}
      onScan={() => {
        scans += 1
      }}
    />,
  )
  expect(rig.getByTestId('pair-scan').textContent).toBe(en['app.pair_scan'])
  act(() => {
    fireEvent.click(rig.getByTestId('pair-scan'))
  })
  expect(scans).toBe(1)
})

test('a refused link says it is not a valid pair link and typing clears the message', () => {
  const rig = renderUi(<PairScreen onSubmit={() => false} />)
  type(rig.getByTestId('pair-field'), 'nonsense')
  act(() => {
    fireEvent.click(rig.getByTestId('pair-continue'))
  })
  expect(rig.getByRole('alert').textContent).toBe(en['app.pair_link_invalid'])
  type(rig.getByTestId('pair-field'), 'nonsense2')
  expect(rig.queryByRole('alert')).toBeNull()
})

test('the Enter key of the field submits like Continue', () => {
  const sent: string[] = []
  const rig = renderUi(<PairScreen onSubmit={(text) => (sent.push(text), true)} />)
  const field = rig.getByTestId('pair-field')
  type(field, 'link')
  act(() => {
    fireEvent.keyDown(field, { key: 'Enter' })
  })
  expect(sent).toEqual(['link'])
})

test('the confirm screen names the hub, warns, and connects or cancels', () => {
  const calls: string[] = []
  const rig = renderUi(<ConfirmScreen onCancel={() => calls.push('cancel')} onConfirm={() => calls.push('confirm')} view={view()} />)
  expect(rig.container.textContent).toContain(en['app.confirm_title'].replace('{hub}', 'hub.example.test'))
  expect(rig.container.textContent).toContain(en['app.confirm_body'])
  expect(rig.getByTestId('pair-confirm-yes').textContent).toBe(en['app.confirm_yes'])
  expect(rig.getByTestId('pair-cancel').textContent).toBe(en['app.confirm_no'])
  act(() => {
    fireEvent.click(rig.getByTestId('pair-confirm-yes'))
    fireEvent.click(rig.getByTestId('pair-cancel'))
  })
  expect(calls).toEqual(['confirm', 'cancel'])
})

test('replacing another hub says so and the button reads Replace', () => {
  const rig = renderUi(<ConfirmScreen onCancel={() => undefined} onConfirm={() => undefined} view={view({ current: 'old.example.test' })} />)
  expect(rig.container.textContent).toContain(en['app.confirm_replace'].replace('{current}', 'old.example.test').replace('{hub}', 'hub.example.test'))
  expect(rig.getByTestId('pair-confirm-yes').textContent).toBe(en['app.confirm_replace_yes'])
})

test('while connecting the button says so and cannot be pressed again', () => {
  const calls: string[] = []
  const rig = renderUi(<ConfirmScreen onCancel={() => undefined} onConfirm={() => calls.push('confirm')} view={view({ working: true })} />)
  const yes = rig.getByTestId('pair-confirm-yes')
  expect(yes.textContent).toBe(en['app.pairing'])
  expect(yes.getAttribute('aria-disabled')).toBe('true')
  act(() => {
    fireEvent.click(yes)
  })
  expect(calls).toEqual([])
})

test('every pair failure is named from the catalog and the retry time is filled in', () => {
  expect(pairErrorText({ kind: 'invalid_code' })).toBe(en['app.err_code'])
  expect(pairErrorText({ kind: 'too_many', retryAfter: 42 })).toBe(en['app.err_many'].replace('{seconds}', '42'))
  expect(pairErrorText({ kind: 'network' })).toBe(en['app.err_network'])
  expect(pairErrorText({ kind: 'certificate' })).toBe(en['app.err_cert'])
  expect(pairErrorText({ kind: 'server' })).toBe(en['app.err_server'])
  setUiLocale('tr')
  expect(pairErrorText({ kind: 'network' })).toBe(tr['app.err_network'])
  const rig = renderUi(<ConfirmScreen onCancel={() => undefined} onConfirm={() => undefined} view={view({ error: { kind: 'certificate' } })} />)
  expect(rig.getByRole('alert').textContent).toBe(tr['app.err_cert'])
})

test('a bad deep link shows the invalid message with one button that closes it, and nothing shows without a request', () => {
  const calls: string[] = []
  const rig = renderUi(<ConfirmScreen onCancel={() => calls.push('cancel')} onConfirm={() => undefined} view={view({ pending: undefined, badLink: true })} />)
  expect(rig.getByTestId('pair-confirm').textContent).toContain(en['app.pair_link_invalid'])
  expect(rig.queryByTestId('pair-confirm-yes')).toBeNull()
  act(() => {
    fireEvent.click(rig.getByTestId('pair-cancel'))
  })
  expect(calls).toEqual(['cancel'])
  cleanup()
  const none = renderUi(<ConfirmScreen onCancel={() => undefined} onConfirm={() => undefined} view={view({ pending: undefined })} />)
  expect(none.queryByTestId('pair-confirm')).toBeNull()
})

test('the confirm screen covers the whole screen over what is behind it', () => {
  const rig = renderUi(<ConfirmScreen onCancel={() => undefined} onConfirm={() => undefined} view={view()} />)
  const cover = css(rig.getByTestId('pair-confirm'))
  expect([cover.position, cover.top, cover.left, cover.right, cover.bottom]).toEqual(['absolute', '0px', '0px', '0px', '0px'])
})

test('the revoked and the outdated screens offer one action each', () => {
  const calls: string[] = []
  const revoked = renderUi(<RevokedScreen onPairAgain={() => calls.push('again')} />)
  expect(revoked.container.textContent).toContain(en['app.revoked_title'])
  expect(revoked.container.textContent).toContain(en['app.revoked_body'])
  act(() => {
    fireEvent.click(revoked.getByTestId('pair-again'))
  })
  cleanup()
  const outdated = renderUi(<OutdatedScreen onLogout={() => calls.push('logout')} />)
  expect(outdated.container.textContent).toContain(en['app.update_title'])
  expect(outdated.container.textContent).toContain(en['app.update_body'])
  expect(outdated.getByTestId('pair-logout').textContent).toBe(en['app.logout'])
  act(() => {
    fireEvent.click(outdated.getByTestId('pair-logout'))
  })
  expect(calls).toEqual(['again', 'logout'])
})

test('every button keeps at least 44 px height and width and the field is that tall', () => {
  expect(TOUCH_MIN).toBe(44)
  const rig = renderUi(<PairScreen onSubmit={() => true} />)
  const button = css(rig.getByTestId('pair-continue'))
  expect([button.minHeight, button.minWidth]).toEqual(['44px', '44px'])
  expect(css(rig.getByTestId('pair-field')).minHeight).toBe('44px')
})

test('the confirm screen dismisses the keyboard when it opens and not while it stays hidden', () => {
  const dismiss = spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined)
  const noop = (): undefined => undefined
  const rig = renderUi(<ConfirmScreen view={view({ pending: undefined })} onConfirm={noop} onCancel={noop} />)
  expect(dismiss).toHaveBeenCalledTimes(0)
  rig.rerender(<ConfirmScreen view={view()} onConfirm={noop} onCancel={noop} />)
  expect(dismiss).toHaveBeenCalledTimes(1)
  dismiss.mockRestore()
})
