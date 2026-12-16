import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PhoneApp } from './phone-app'
import type { AppHandle } from './phone-app'
import { KEYFRAMES, UiContext, c } from './phone-kit'
import { tokens } from '../src/theme/tokens'

function Keyboard({ landscape }: { landscape: boolean }) {
  const rows = ['q w e r t y u i o p', 'a s d f g h j k l', '⇧ z x c v b n m ⌫', '123 , space . ↵']
  return (
    <div
      style={{
        background: '#1b1b1f',
        padding: '8px 4px',
        height: landscape ? 120 : 250,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        flexShrink: 0,
      }}
    >
      {(landscape ? rows.slice(0, 2) : rows).map((row) => (
        <div key={row} style={{ display: 'flex', gap: 4, justifyContent: 'center', flex: 1 }}>
          {row.split(' ').map((key) => (
            <div
              key={key}
              style={{
                flex: key === 'space' ? 5 : 1,
                background: '#2e2e33',
                borderRadius: 6,
                color: '#ddd',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 15,
              }}
            >
              {key}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function Phone({ width, height, fs, landscape }: { width: number; height: number; fs: number; landscape: boolean }) {
  const [keyboard, setKeyboard] = useState(false)
  const handle = useRef<AppHandle | null>(null)
  const w = landscape ? height : width
  const h = landscape ? width : height
  const insetLeft = landscape ? 28 : 0
  const ui = { fs, width: w, landscape, keyboard, setKeyboard, toast: () => undefined }
  return (
    <div style={{ width: w + 16, flexShrink: 0 }}>
      <div style={{ color: '#888', fontSize: 13, textAlign: 'center', marginBottom: 6 }}>
        {w} × {h}, text {Math.round(fs * 100)}%
      </div>
      <div style={{ background: '#000', borderRadius: 30, padding: 8, boxShadow: '0 0 0 2px #333, 0 12px 40px rgba(0,0,0,.5)' }}>
        <div
          style={{
            width: w,
            height: h,
            borderRadius: 22,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            background: c.bg,
            position: 'relative',
          }}
        >
          <div
            style={{
              height: 26,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '0 18px',
              fontSize: 12,
              color: '#ddd',
              background: c.panel,
              flexShrink: 0,
            }}
          >
            <span>9:41</span>
            <span>5G ▮▮▮</span>
          </div>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', paddingLeft: insetLeft }}>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', position: 'relative' }}>
              <UiContext.Provider value={ui}>
                <PhoneApp
                  register={(next) => {
                    handle.current = next
                  }}
                />
              </UiContext.Provider>
            </div>
          </div>
          {keyboard ? <Keyboard landscape={landscape} /> : null}
          <div style={{ height: 30, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <button
              type="button"
              aria-label="System back"
              onClick={() => handle.current?.hardwareBack()}
              style={{ background: '#222', color: '#ddd', border: 0, borderRadius: 14, padding: '3px 26px', fontSize: 13, cursor: 'pointer' }}
            >
              ◀ Back (system gesture)
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Page() {
  const [fs, setFs] = useState(1)
  const [landscape, setLandscape] = useState(false)
  const button = (active: boolean) => ({
    background: active ? c.accent : '#2c2c2c',
    color: '#fff',
    border: 0,
    borderRadius: 18,
    padding: '8px 16px',
    fontSize: 14,
    cursor: 'pointer',
    fontFamily: tokens.font.family,
  })
  return (
    <div style={{ padding: 20, fontFamily: tokens.font.family, color: '#ddd' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <b style={{ marginRight: 8 }}>Scherff phone layout preview (mock)</b>
        {[1, 1.3, 2].map((value) => (
          <button key={value} type="button" style={button(fs === value)} onClick={() => setFs(value)}>
            Text {Math.round(value * 100)}%
          </button>
        ))}
        <button type="button" style={button(landscape)} onClick={() => setLandscape(!landscape)}>
          Landscape
        </button>
      </div>
      <div style={{ fontSize: 13, color: '#999', marginBottom: 16, maxWidth: 900 }}>
        Tap to open. Hold a list row or a folder for half a second for its menu. The pencil and arrow buttons by a message reply or edit. Tap the message box to
        bring up the keyboard. The bar under each phone is the system back gesture.
      </div>
      <div style={{ display: 'flex', gap: 40, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <Phone key={`a${String(landscape)}`} width={360} height={740} fs={fs} landscape={landscape} />
        <Phone key={`b${String(landscape)}`} width={390} height={800} fs={fs} landscape={landscape} />
      </div>
    </div>
  )
}

const style = document.createElement('style')
style.textContent = `${KEYFRAMES}@font-face{font-family:'Roboto';src:url(/fonts/roboto-latin.woff2) format('woff2');font-weight:100 900}html,body{margin:0;background:#111}*{-webkit-tap-highlight-color:transparent}`
document.head.append(style)
const rootElement = document.getElementById('root')
if (rootElement === null) throw new Error('Missing root')
createRoot(rootElement).render(<Page />)
