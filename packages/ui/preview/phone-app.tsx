import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { ChatScreen, convOf } from './phone-chat'
import { FolderMenu, Login, More, MoveSheet, NewFolder, NewSession, Picker, Resume, RowMenu, Upload } from './phone-flows'
import { Santral, Terminal, Viewer } from './phone-full'
import { Anim, T, UiContext, c } from './phone-kit'
import { ListScreen } from './phone-list'

export type LayerSpec =
  | { k: 'santral' | 'terminal' | 'viewer' | 'new' | 'resume' | 'login' | 'upload' | 'more' | 'newfolder' }
  | { k: 'rowmenu' | 'foldermenu' | 'move'; id: string }
  | { k: 'picker'; title: string; options: string[]; value: string; onPick: (value: string) => void }

export interface Nav {
  push: (layer: LayerSpec) => void
  swap: (layer: LayerSpec) => void
  close: () => void
  closeAll: () => void
  back: () => void
  openChat: (id: string) => void
  toast: (text: string) => void
  keyboard: (value: boolean) => void
}

export interface AppHandle {
  hardwareBack: () => void
}

export function PhoneApp({ register }: { register: (handle: AppHandle) => void }) {
  const ui = useContext(UiContext)
  const [chat, setChat] = useState<string | null>(null)
  const [layers, setLayers] = useState<LayerSpec[]>([])
  const [reorder, setReorder] = useState(false)
  const [toastText, setToastText] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const toast = useCallback((text: string) => {
    setToastText(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToastText(null), 3500)
  }, [])
  const nav: Nav = {
    push: (layer) => setLayers((now) => [...now, layer]),
    swap: (layer) => setLayers((now) => [...now.slice(0, -1), layer]),
    close: () => setLayers((now) => now.slice(0, -1)),
    closeAll: () => setLayers([]),
    back: () => setChat(null),
    openChat: (id) => setChat(id),
    toast,
    keyboard: ui.setKeyboard,
  }
  const navRef = useRef(nav)
  navRef.current = nav
  const stateRef = useRef({ layers, chat, reorder })
  stateRef.current = { layers, chat, reorder }
  useEffect(() => {
    register({
      hardwareBack: () => {
        const now = stateRef.current
        if (now.layers.length > 0) navRef.current.close()
        else if (now.chat !== null) navRef.current.back()
        else if (now.reorder) setReorder(false)
        ui.setKeyboard(false)
      },
    })
  }, [register, ui])
  const top = layers[layers.length - 1]
  const render = (layer: LayerSpec) => {
    switch (layer.k) {
      case 'santral':
        return <Santral nav={nav} />
      case 'terminal':
        return <Terminal nav={nav} />
      case 'viewer':
        return <Viewer nav={nav} />
      case 'new':
        return <NewSession nav={nav} />
      case 'resume':
        return <Resume nav={nav} />
      case 'login':
        return <Login nav={nav} />
      case 'upload':
        return <Upload nav={nav} />
      case 'more':
        return <More nav={nav} />
      case 'newfolder':
        return <NewFolder nav={nav} />
      case 'rowmenu':
        return <RowMenu id={layer.id} nav={nav} setReorder={setReorder} />
      case 'foldermenu':
        return <FolderMenu id={layer.id} nav={nav} setReorder={setReorder} />
      case 'move':
        return <MoveSheet id={layer.id} nav={nav} />
      case 'picker':
        return <Picker title={layer.title} options={layer.options} value={layer.value} onPick={layer.onPick} nav={nav} />
    }
  }
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, overflow: 'hidden' }}>
      <ListScreen nav={nav} reorder={reorder} setReorder={setReorder} />
      {chat === null ? null : (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', flexDirection: 'column', zIndex: 10 }}>
          <Anim name="slide-in" style={{ flex: 1, minHeight: 0 }}>
            <ChatScreen conv={convOf(chat)} nav={nav} />
          </Anim>
        </div>
      )}
      {layers.map((layer, index) => (
        <View
          key={`${layer.k}-${String(index)}`}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 20 + index, pointerEvents: layer === top ? 'auto' : 'none' }}
        >
          {render(layer)}
        </View>
      ))}
      {toastText === null ? null : (
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 84, display: 'flex', justifyContent: 'center', zIndex: 90, pointerEvents: 'none' }}>
          <Anim name="toast-in">
            <View style={{ backgroundColor: c.toast, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8, maxWidth: '90%' }}>
              <T s={14} color={c.toastText}>
                {toastText}
              </T>
            </View>
          </Anim>
        </div>
      )}
    </View>
  )
}
