export const LOGIN_KEYS = [
  'login.account_title',
  'login.provider_title',
  'login.provider_hint',
  'login.account_hint',
  'login.account_code',
  'login.account_send',
  'login.waiting',
  'login.device_hint',
  'login.device_waiting',
  'login.account_open',
  'login.done',
  'login.verifying',
  'login.retry',
  'login.account_cancel',
] as const

type LoginKey = (typeof LOGIN_KEYS)[number]

export const loginEn: Record<LoginKey, string> = {
  'login.account_title': 'Add {provider} account',
  'login.provider_title': 'Log in to {provider}',
  'login.provider_hint': 'Open the login page, sign in, then paste the code you get here.',
  'login.account_hint': 'Open the login page, sign in, then paste the code you get here.',
  'login.account_code': 'Code',
  'login.account_send': 'Submit',
  'login.waiting': 'Preparing the sign in link…',
  'login.device_hint': 'Open the login page, sign in and enter this code there. This window closes by itself.',
  'login.device_waiting': 'Waiting for the sign in…',
  'login.account_open': 'Open login page',
  'login.done': 'Logged in',
  'login.verifying': 'Verifying the sign in…',
  'login.retry': 'Try again',
  'login.account_cancel': 'Cancel',
}

export const loginTr: Record<LoginKey, string> = {
  'login.account_title': '{provider} hesabı ekle',
  'login.provider_title': '{provider} girişi',
  'login.provider_hint': 'Giriş sayfasını aç, giriş yap, sonra aldığın kodu buraya yapıştır.',
  'login.account_hint': 'Giriş sayfasını aç, giriş yap, sonra aldığın kodu buraya yapıştır.',
  'login.account_code': 'Kod',
  'login.account_send': 'Gönder',
  'login.waiting': 'Giriş bağlantısı hazırlanıyor…',
  'login.device_hint': 'Giriş sayfasını aç, giriş yap ve bu kodu orada gir. Bu pencere kendiliğinden kapanır.',
  'login.device_waiting': 'Giriş bekleniyor…',
  'login.account_open': 'Giriş sayfasını aç',
  'login.done': 'Giriş yapıldı',
  'login.verifying': 'Giriş doğrulanıyor…',
  'login.retry': 'Tekrar dene',
  'login.account_cancel': 'İptal',
}
