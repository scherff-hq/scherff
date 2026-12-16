import type { Locale } from '@scherff/sdk/browser'
import type { Assets } from './assets'
import { escapeHtml } from './auth/pages'

export interface PageValues {
  appId: string
  locale: Locale
  basePath: string
}

export function renderPage(assets: Assets, values: PageValues, name: string): string {
  const template = assets.files.get(name)
  if (template === undefined) throw new Error(`The page ${name} is missing from the bundle`)
  return new TextDecoder()
    .decode(template.body)
    .replaceAll('__APP_ID__', escapeHtml(values.appId))
    .replaceAll('__LOCALE__', escapeHtml(values.locale))
    .replaceAll('__BASE__', escapeHtml(values.basePath))
}
