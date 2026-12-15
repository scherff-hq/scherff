import { expect, test } from 'bun:test'
import { API_VERSION } from '../src/index'
import { translate } from '../src/i18n/ui'
import { en } from '../src/i18n/en'
import { WEB_KEYS } from '../src/i18n/keys'

const APP_KEYS = [
  'app.pair_title',
  'app.pair_hint',
  'app.pair_field',
  'app.pair_continue',
  'app.pair_link_invalid',
  'app.confirm_title',
  'app.confirm_body',
  'app.confirm_replace',
  'app.confirm_yes',
  'app.confirm_replace_yes',
  'app.confirm_no',
  'app.pairing',
  'app.err_code',
  'app.err_many',
  'app.err_network',
  'app.err_cert',
  'app.err_server',
  'app.update_title',
  'app.update_body',
  'app.revoked_title',
  'app.revoked_body',
  'app.revoked_action',
  'app.link_up',
  'app.conversations_count',
  'app.logout',
  'app.account',
  'app.logout_confirm',
  'app.block_unknown',
  'app.messages_failed',
  'desktop.pair_title',
  'desktop.pair_hint',
  'desktop.revoked_title',
  'desktop.confirm_body',
  'desktop.confirm_replace',
]

test('the app texts exist in both languages', () => {
  for (const key of APP_KEYS) {
    expect(WEB_KEYS as readonly string[]).toContain(key)
    expect(en[key as keyof typeof en]).toBeString()
  }
  expect(translate('tr', 'app.err_many', { seconds: 7 })).toContain('7')
  expect(translate('en', 'app.conversations_count', { count: 3 })).toContain('3')
})

test('the api version is readable from the package entry without the schemas', () => {
  expect(API_VERSION).toBe(1)
})
