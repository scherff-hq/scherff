import { createRoot } from 'react-dom/client'
import { PairPage } from '../src/auth/Pair'
import type { PairEnv } from '../src/auth/Pair'
import { hubBase } from './host.web'

const root = document.getElementById('app')
if (root === null) throw new Error('Missing app root')

function meta(name: string): string | undefined {
  return document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? undefined
}

function envOf(): PairEnv {
  return {
    href: location.href,
    base: hubBase(),
    language: navigator.language,
    appId: meta('scherff-app-id') ?? '',
    hubLocale: meta('scherff-locale'),
    clipboard: navigator.clipboard,
  }
}

const app = createRoot(root)
const draw = (): void => {
  app.render(<PairPage env={envOf()} />)
}
draw()
window.addEventListener('hashchange', draw)
