import { expect, test } from 'bun:test'
import { createAdapter } from '../src/index'
import { parseOptions } from '../src/options'

const valid = { publicOrigin: 'https://panel.example.test' }

test('defaults fill port, hostname, base path and proxy trust', () => {
  expect(parseOptions(valid)).toEqual({
    publicOrigin: 'https://panel.example.test',
    port: 7788,
    hostname: '127.0.0.1',
    basePath: '/',
    trustProxy: false,
    deviceIdleDays: 180,
    appId: 'com.scherffhq.mobile',
    notificationRetentionDays: 30,
    presenceIdleSeconds: 120,
    pushTitleMaxChars: 80,
    pushPreviewMaxChars: 140,
    otaMaxUploadBytes: 268435456,
    otaAdminHostname: '127.0.0.1',
    otaAdminPort: 7789,
    otaKeepApks: 5,
    otaKeepDesktop: 5,
    notificationDelaySeconds: 8,
    quotaWaitSeconds: 60,
  })
})

test('a preview app id is accepted', () => {
  expect(parseOptions({ ...valid, appId: 'com.scherffhq.mobile.preview' }).appId).toBe('com.scherffhq.mobile.preview')
})

test('the public origin is reduced to its origin', () => {
  expect(parseOptions({ publicOrigin: 'https://panel.example.test/some/path?x=1' }).publicOrigin).toBe('https://panel.example.test')
})

test('invalid options name the field', () => {
  const cases: [unknown, string][] = [
    [{}, 'publicOrigin'],
    [{ publicOrigin: 'ftp://panel.example.test' }, 'publicOrigin'],
    [{ ...valid, port: 'x' }, 'port'],
    [{ ...valid, port: 70000 }, 'port'],
    [{ ...valid, basePath: 'panel' }, 'basePath'],
    [{ ...valid, basePath: '/panel' }, 'basePath'],
    [{ ...valid, trustProxy: 'yes' }, 'trustProxy'],
    [{ ...valid, locale: 'de' }, 'locale'],
    [{ ...valid, quotaWaitSeconds: 0 }, 'quotaWaitSeconds'],
    [{ ...valid, quotaWaitSeconds: 3601 }, 'quotaWaitSeconds'],
    [{ ...valid, quotaWaitSeconds: 1.5 }, 'quotaWaitSeconds'],
    [{ ...valid, appId: 'not an id' }, 'appId'],
    [{ ...valid, appId: 'com.example.test"><script>' }, 'appId'],
    [{ ...valid, appId: 'single' }, 'appId'],
    [{ ...valid, extra: 1 }, 'extra'],
    [null, 'options'],
  ]
  for (const [options, field] of cases) expect(() => parseOptions(options)).toThrow(field)
})

test('createAdapter validates at creation and has the id web', () => {
  expect(createAdapter(valid).id).toBe('web')
  expect(() => createAdapter({})).toThrow('publicOrigin')
})

test('the quota wait can be set in seconds', () => {
  expect(parseOptions({ ...valid, quotaWaitSeconds: 90 }).quotaWaitSeconds).toBe(90)
})

test('the push service account file is optional and has no default', () => {
  expect(parseOptions({ publicOrigin: 'https://panel.example.test' }).fcmServiceAccountFile).toBeUndefined()
  expect(parseOptions({ publicOrigin: 'https://panel.example.test', fcmServiceAccountFile: '/etc/scherff/service-account.json' }).fcmServiceAccountFile).toBe(
    '/etc/scherff/service-account.json',
  )
})
