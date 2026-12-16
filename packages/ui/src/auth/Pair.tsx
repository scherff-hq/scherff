import { useEffect, useMemo, useRef, useState } from 'react'
import { setUiLocale, ui } from '@scherff/client'
import type { Locale } from '@scherff/sdk/browser'

export interface PairEnv {
  href: string
  base: string
  language: string
  appId: string
  hubLocale: string | undefined
  clipboard: { writeText(text: string): Promise<void> } | undefined
}

const CODE = /^[A-Za-z0-9_-]{43}$/
const SCHEME = 'scherff'

function pairLocale(language: string, hubLocale: string | undefined): Locale {
  const lowered = language.toLowerCase()
  if (lowered.startsWith('tr')) return 'tr'
  if (lowered.startsWith('en')) return 'en'
  return hubLocale === 'tr' ? 'tr' : 'en'
}

function pairCode(href: string): string | undefined {
  const found = /^#c=(.*)$/.exec(new URL(href).hash)?.[1]
  return found !== undefined && CODE.test(found) ? found : undefined
}

function intentLink(env: PairEnv, code: string): string {
  const hub = new URL(env.base, env.href).href
  const fallback = encodeURIComponent(env.href)
  return `intent://pair?hub=${encodeURIComponent(hub)}&code=${code}#Intent;scheme=${SCHEME};package=${env.appId};S.browser_fallback_url=${fallback};end`
}

function desktopLink(env: PairEnv, code: string): string {
  const hub = new URL(env.base, env.href).href
  return `${SCHEME}://pair?hub=${encodeURIComponent(hub)}&code=${code}`
}

function CopySection({ env }: { env: PairEnv }): React.JSX.Element {
  const [status, setStatus] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const copy = (): void => {
    field.current?.select()
    const done = env.clipboard === undefined ? Promise.reject(new Error('no clipboard')) : env.clipboard.writeText(env.href)
    done.then(
      () => {
        setStatus(ui('pair.copied'))
      },
      () => {
        setStatus(ui('pair.copy_failed'))
      },
    )
  }
  return (
    <div className="pair-copying">
      <button className="pair-btn pair-copy" data-testid="pair-copy" onClick={copy} type="button">
        {ui('pair.copy')}
      </button>
      <p className="pair-status" data-testid="pair-status" role="status">
        {status}
      </p>
      <input aria-label={ui('pair.link_label')} className="pair-link" data-testid="pair-link" readOnly ref={field} type="text" value={env.href} />
      <p className="pair-note">{ui('pair.copy_hint')}</p>
    </div>
  )
}

export function PairPage({ env }: { env: PairEnv }): React.JSX.Element {
  const locale = useMemo(() => {
    const picked = pairLocale(env.language, env.hubLocale)
    setUiLocale(picked)
    return picked
  }, [env.language, env.hubLocale])
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = ui('pair.title')
  }, [locale])
  const code = pairCode(env.href)
  return (
    <main className="pair">
      <h1>{ui('pair.title')}</h1>
      {code === undefined ? (
        <p className="pair-invalid" role="alert">
          {ui('pair.invalid')}
        </p>
      ) : (
        <>
          <p className="pair-note">{ui('pair.help')}</p>
          <a className="pair-btn pair-open" data-testid="pair-open" href={intentLink(env, code)}>
            {ui('pair.open')}
          </a>
          <a className="pair-btn pair-open-desktop" data-testid="pair-open-desktop" href={desktopLink(env, code)}>
            {ui('pair.open_desktop')}
          </a>
          <p className="pair-note">{ui('pair.no_app')}</p>
          <CopySection env={env} key={env.href} />
        </>
      )}
    </main>
  )
}
