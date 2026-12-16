import { decodeToPage, encode, pagePort } from '../src/terminal/bridge'
import type { FromPage } from '../src/terminal/bridge'
import { xtermScreen } from '../src/terminal/xtermScreen'

interface NativeBridge {
  postMessage(message: string): void
}

const bridge = (window as unknown as { ReactNativeWebView?: NativeBridge }).ReactNativeWebView
const screen = document.getElementById('screen')
const box = document.getElementById('box')
if (bridge === undefined || screen === null || box === null) throw new Error('Terminal page needs the phone web view')

const port = pagePort(
  (message: FromPage) => {
    bridge.postMessage(encode(message))
  },
  xtermScreen(screen),
  () => {
    box.scrollTop = box.scrollHeight
  },
)

Object.assign(window, {
  __scherffReceive: (raw: string) => {
    const message = decodeToPage(raw)
    if (message !== undefined) port.receive(message)
  },
})
