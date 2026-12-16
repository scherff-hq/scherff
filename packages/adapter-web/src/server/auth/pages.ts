import type { Locale } from '@scherff/sdk/browser'
import type { WebKey } from '@scherff/client'
import { LOGIN_LINK_COMMAND, translate } from '@scherff/client'

const STYLE =
  'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#212121;color:#eee;font:16px system-ui,sans-serif}' +
  'form{display:grid;gap:12px;width:min(320px,86vw)}input,button{font:inherit;padding:10px;border-radius:8px;border:1px solid #555;background:#2c2c2c;color:inherit}' +
  'button{background:#3b82f6;border-color:#3b82f6;cursor:pointer}p{margin:0;color:#f87171}h1{font-size:20px;margin:0}' +
  'small{color:#aaa;font-size:13px;line-height:1.5}code{font-family:ui-monospace,monospace;overflow-wrap:anywhere;user-select:all;color:#eee}'

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

export interface LoginPage {
  basePath: string
  token?: string
  message?: 'login.failed' | 'login.blocked'
}

export function loginPage(locale: Locale, page: LoginPage): string {
  const text = (key: WebKey): string => escapeHtml(translate(locale, key))
  const message = page.message === undefined ? '' : `<p role="alert">${text(page.message)}</p>`
  const field =
    page.token === undefined
      ? `<input type="password" name="password" autocomplete="current-password" aria-label="${text('login.password')}" placeholder="${text('login.password')}" required autofocus>`
      : `<input type="hidden" name="t" value="${escapeHtml(page.token)}"><span>${text('login.link_hint')}</span>`
  const hint =
    page.token === undefined
      ? `<small>${text('login.no_password_before')} <code>${escapeHtml(LOGIN_LINK_COMMAND)}</code> ${text('login.no_password_after')}</small>`
      : ''
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${text('login.title')}</title><style>${STYLE}</style></head><body><form method="post" action="${escapeHtml(page.basePath)}login"><h1>${text('login.title')}</h1>${message}${field}<button type="submit">${text('login.submit')}</button>${hint}</form></body></html>`
}
