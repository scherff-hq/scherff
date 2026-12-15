import { createRoot } from 'react-dom/client'
import { DesktopApp } from './DesktopApp'
import { tauriEnv } from './tauri'

const rootElement = document.getElementById('scherff-app')
if (rootElement === null) throw new Error('Missing app root')
const root = createRoot(rootElement)

void tauriEnv().then((env) => {
  root.render(<DesktopApp env={env} />)
})
