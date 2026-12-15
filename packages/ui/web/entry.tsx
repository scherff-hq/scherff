import { createRoot } from 'react-dom/client'
import { ScherffApp } from '../src/App'
import { webHost } from './host.web'

const rootElement = document.getElementById('scherff-app')
if (rootElement === null) throw new Error('Missing app root')

createRoot(rootElement).render(<ScherffApp host={webHost()} />)
