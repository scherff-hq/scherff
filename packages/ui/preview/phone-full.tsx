import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { QUOTA } from './phone-data'
import { Anim, Btn, IconBtn, T, c, useUi } from './phone-kit'
import type { Nav } from './phone-app'
import { Header } from './phone-sheet'

const Layer = ({ children, name = 'rise-in' }: { children: ReactNode; name?: 'rise-in' | 'fade-in' }) => (
  <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 30, display: 'flex', flexDirection: 'column' }}>
    <Anim name={name} style={{ flex: 1, minHeight: 0 }}>
      {children}
    </Anim>
  </div>
)

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ backgroundColor: c.panel, borderRadius: 14, padding: 12, gap: 10, marginHorizontal: 8, marginBottom: 12 }}>
      <T s={14} w="500" color={c.accentL} style={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>
        {title}
      </T>
      {children}
    </View>
  )
}

function Chip({ label, onPress, wide }: { label: string; onPress: () => void; wide?: boolean }) {
  return (
    <Btn
      onPress={onPress}
      hover={c.hover2}
      style={{
        minHeight: 44,
        borderRadius: 22,
        backgroundColor: c.field,
        paddingHorizontal: 16,
        justifyContent: 'center',
        alignItems: 'center',
        flexGrow: wide === true ? 1 : 0,
        flexBasis: wide === true ? '45%' : undefined,
      }}
    >
      <T s={14} w="500" lines={1}>
        {label}
      </T>
    </Btn>
  )
}

function Bar({ label, pct, reset }: { label: string; pct: number; reset: string }) {
  const color = pct > 80 ? c.err : c.accent
  return (
    <View style={{ gap: 3 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: '24%' }}>
          <T s={13} color={c.dim}>
            {label}
          </T>
        </View>
        <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: c.field, overflow: 'hidden' }}>
          <View style={{ width: `${pct}%`, height: 8, backgroundColor: color }} />
        </View>
        <View style={{ width: 44, alignItems: 'flex-end' }}>
          <T s={13}>{pct === 100 ? 'used up' : `${String(pct)}%`}</T>
        </View>
      </View>
      {reset === '' ? null : (
        <T s={12} color={c.dim} style={{ marginLeft: '24%', paddingLeft: 10 }}>
          {reset}
        </T>
      )}
    </View>
  )
}

function Qr() {
  const cells = Array.from({ length: 29 * 29 }, (_, index) => {
    const x = index % 29
    const y = Math.floor(index / 29)
    const finder = (x < 8 && y < 8) || (x > 20 && y < 8) || (x < 8 && y > 20)
    if (finder) {
      const lx = x % 22 > 7 ? x - 22 : x % 22
      const ly = y > 20 ? y - 21 : y
      return lx === 0 || lx === 6 || ly === 0 || ly === 6 || (lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4)
    }
    return (x * 7 + y * 13 + x * y) % 5 < 2
  })
  return (
    <View style={{ backgroundColor: '#fff', padding: 16, borderRadius: 12, alignSelf: 'center' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(29, 6px)', gridAutoRows: '6px' }}>
        {cells.map((on, index) => (
          <div key={index} style={{ background: on ? '#000' : '#fff' }} />
        ))}
      </div>
    </View>
  )
}

export function Santral({ nav }: { nav: Nav }) {
  const [confirm, setConfirm] = useState<string | null>(null)
  const [pair, setPair] = useState(false)
  const [mode, setMode] = useState('At the desk')
  const [mirror, setMirror] = useState('Summary')
  const [lang, setLang] = useState('English')
  const sessions = ['Scherff web panel', 'API refactor', 'Lab experiments']
  const set = (label: string, value: string, onPress: () => void) => (
    <Btn
      key={label}
      onPress={onPress}
      hover={c.hover2}
      style={{
        flexGrow: 1,
        flexBasis: '45%',
        minHeight: 60,
        borderRadius: 12,
        backgroundColor: c.field,
        paddingHorizontal: 14,
        paddingVertical: 8,
        justifyContent: 'center',
      }}
    >
      <T s={12} color={c.dim}>
        {label}
      </T>
      <T s={14} w="500">
        {value}
      </T>
    </Btn>
  )
  return (
    <Layer>
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Control" onClose={nav.close} />
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 8 }}>
            <Chip wide label="New session" onPress={() => nav.push({ k: 'new' })} />
            <Chip wide label="Resume" onPress={() => nav.push({ k: 'resume' })} />
            <Chip wide label="Add repo" onPress={() => nav.toast('Repo wizard opens as chat steps')} />
            <Chip wide label="Open PRs" onPress={() => nav.toast('Open PRs')} />
          </View>
          <View style={{ marginHorizontal: 8, marginBottom: 12, backgroundColor: c.in, borderRadius: 12, padding: 10, gap: 8 }}>
            <T>Waiting for you: merge the phone preview branch?</T>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn
                onPress={() => nav.toast('Yes')}
                hover={c.kbHover}
                style={{ flex: 1, minHeight: 46, borderRadius: 8, backgroundColor: c.kb, alignItems: 'center', justifyContent: 'center' }}
              >
                <T s={15}>Yes</T>
              </Btn>
              <Btn
                onPress={() => nav.toast('No')}
                hover={c.kbHover}
                style={{ flex: 1, minHeight: 46, borderRadius: 8, backgroundColor: c.kb, alignItems: 'center', justifyContent: 'center' }}
              >
                <T s={15}>No</T>
              </Btn>
            </View>
          </View>
          <Card title="Quota">
            {QUOTA.map((machine) => (
              <View key={machine.machine} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: machine.online ? c.live : c.swOff }} />
                  <T w="500">{machine.machine}</T>
                  <T s={14} color={c.dim}>
                    {machine.online ? 'online' : 'offline'}
                  </T>
                </View>
                {machine.online ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Chip label="Add Claude account" onPress={() => nav.push({ k: 'login' })} />
                    <Chip label="Install Codex" onPress={() => nav.toast('Installing…')} />
                  </View>
                ) : null}
                {machine.accounts.map((account) => (
                  <View key={account.label} style={{ gap: 6, paddingLeft: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <View style={{ flex: 1, minWidth: 80 }}>
                        <T w="500">{account.label}</T>
                      </View>
                      {account.tags.map((tag) => (
                        <View key={tag} style={{ borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: c.accentBg }}>
                          <T s={12} color={c.accentL}>
                            {tag}
                          </T>
                        </View>
                      ))}
                      <IconBtn name="trash" label="Remove account" size={40} onPress={() => setConfirm(account.label)} />
                    </View>
                    {confirm === account.label ? (
                      <View style={{ gap: 8, padding: 8, borderRadius: 10, backgroundColor: c.field }}>
                        <T s={14} color={c.dim}>
                          Remove this account from the machine?
                        </T>
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <Chip
                            wide
                            label="Remove"
                            onPress={() => {
                              setConfirm(null)
                              nav.toast('Removed')
                            }}
                          />
                          <Chip wide label="Cancel" onPress={() => setConfirm(null)} />
                        </View>
                      </View>
                    ) : null}
                    <Bar label="Session" pct={account.session} reset={account.resetS} />
                    <Bar label="Weekly" pct={account.weekly} reset={account.resetW} />
                  </View>
                ))}
              </View>
            ))}
          </Card>
          <Card title="Sessions">
            {sessions.map((name, index) => (
              <View key={name}>
                <Btn
                  onPress={() => {
                    nav.close()
                    nav.openChat('web')
                  }}
                  onLongPress={() => setConfirm(name)}
                  style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10 }}
                >
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: index === 0 ? c.live : c.warn }} />
                  <View style={{ flex: 1 }}>
                    <T lines={1}>{name}</T>
                    <T s={13} color={c.dim} lines={1}>
                      mac · main@x
                    </T>
                  </View>
                  <IconBtn name="close" label="Close session" size={40} onPress={() => setConfirm(name)} />
                </Btn>
                {confirm === name ? (
                  <View style={{ gap: 8, padding: 8, borderRadius: 10, backgroundColor: c.field }}>
                    <T s={14} color={c.dim}>
                      Close this session?
                    </T>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Chip
                        wide
                        label="Close"
                        onPress={() => {
                          setConfirm(null)
                          nav.toast('Closed')
                        }}
                      />
                      <Chip wide label="Cancel" onPress={() => setConfirm(null)} />
                    </View>
                  </View>
                ) : null}
              </View>
            ))}
          </Card>
          <Card title="Settings">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {set('Mode', mode, () => setMode(mode === 'At the desk' ? 'Away' : 'At the desk'))}
              {set('Mirror', mirror, () => setMirror(mirror === 'Summary' ? 'Full' : mirror === 'Full' ? 'Text' : 'Summary'))}
              {set('Sync', 'On', () => nav.toast('Sync off'))}
              {set('Language', lang, () => setLang(lang === 'English' ? 'Türkçe' : 'English'))}
              {set('Sign out', 'this device', () => nav.toast('Signed out'))}
              {set('Sign out', 'all devices', () => nav.toast('Signed out everywhere'))}
            </View>
          </Card>
          <Card title="Devices">
            <T s={14} color={c.dim}>
              Phones and computers that can use this hub.
            </T>
            {['Galaxy S23', 'MacBook'].map((name) => (
              <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52 }}>
                <View style={{ flex: 1 }}>
                  <T lines={1}>{name}</T>
                  <T s={13} color={c.dim}>
                    Last seen today
                  </T>
                </View>
                <IconBtn name="trash" label="Remove device" size={40} onPress={() => nav.toast('Tap again to confirm')} />
              </View>
            ))}
            <Chip label={pair ? 'Hide code' : 'Connect a device'} onPress={() => setPair(!pair)} />
            {pair ? (
              <View style={{ gap: 8 }}>
                <Qr />
                <T s={13} color={c.dim} style={{ textAlign: 'center' }}>
                  Scan this with the other device. It expires in 10 minutes.
                </T>
                <Chip label="Copy link" onPress={() => nav.toast('Copied')} />
              </View>
            ) : null}
          </Card>
        </ScrollView>
      </View>
    </Layer>
  )
}

export function Viewer({ nav }: { nav: Nav }) {
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState(false)
  const start = useRef<number | null>(null)
  const last = useRef(0)
  const gradients = ['linear-gradient(135deg,#665fff,#ff516a)', 'linear-gradient(135deg,#28c9b7,#2a9ef1)']
  const finish = (x: number) => {
    if (start.current === null || zoom) return
    const dx = x - start.current
    if (dx < -50) setIndex(1)
    if (dx > 50) setIndex(0)
  }
  return (
    <Layer name="fade-in">
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.95)' }}>
        <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 8, backgroundColor: 'rgba(0,0,0,.5)' }}>
          <View style={{ flex: 1 }}>
            <T w="500" lines={1}>
              {index === 0 ? 'screenshot.png' : 'layout.png'}
            </T>
            <T s={13} color={c.dim}>
              You · 01:42 PM · {index + 1} / 2
            </T>
          </View>
          <IconBtn name="download" label="Download" color={c.text} onPress={() => nav.toast('Saved')} />
          <IconBtn name="close" label="Close" color={c.text} onPress={nav.close} />
        </View>
        <div
          style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', touchAction: 'none', userSelect: 'none' }}
          onPointerDown={(event) => {
            start.current = event.clientX
          }}
          onPointerUp={(event) => {
            finish(event.clientX)
            if (Math.abs(event.clientX - (start.current ?? 0)) < 6) {
              const now = Date.now()
              if (now - last.current < 300) setZoom(!zoom)
              last.current = now
            }
          }}
        >
          <div
            style={{
              width: '92%',
              aspectRatio: '4 / 3',
              borderRadius: 4,
              background: gradients[index],
              transform: zoom ? 'scale(2)' : 'none',
              transition: 'transform 200ms cubic-bezier(0.2,0.8,0.2,1)',
            }}
          />
        </div>
        <View style={{ padding: 10, alignItems: 'center' }}>
          <T s={13} color={c.dim}>
            Swipe sideways for the next picture, pinch or double-tap to zoom, swipe down or press Back to close.
          </T>
        </View>
      </View>
    </Layer>
  )
}

export function Terminal({ nav }: { nav: Nav }) {
  const { keyboard, setKeyboard, fs } = useUi()
  const keys = ['Esc', 'Tab', '↑', '↓', '←', '→', 'Enter', 'Ctrl-C']
  return (
    <Layer>
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <View
          style={{
            minHeight: 52,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingLeft: 16,
            paddingRight: 6,
            backgroundColor: c.panel,
            borderBottomWidth: 1,
            borderBottomColor: c.line,
          }}
        >
          <View style={{ flex: 1 }}>
            <T w="500" lines={1}>
              Scherff web panel
            </T>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.live }} />
            <T s={13} color={c.live}>
              Live
            </T>
          </View>
          <IconBtn name="close" label="Close terminal" onPress={nav.close} />
        </View>
        <Btn onPress={() => setKeyboard(true)} style={{ flex: 1, padding: 8, minHeight: 0 }}>
          <div
            style={{
              fontFamily: 'ui-monospace, Menlo, monospace',
              fontSize: 12 * Math.min(fs, 1.3),
              lineHeight: 1.35,
              color: '#ddd',
              whiteSpace: 'pre',
              overflow: 'hidden',
            }}
          >
            {'$ claude\n> run the tests\n\n  bun test packages/ui\n  42 pass  0 fail\n\n> █'}
          </div>
        </Btn>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 6, backgroundColor: c.panel }}>
          {keys.map((key) => (
            <Btn
              key={key}
              onPress={() => setKeyboard(keyboard)}
              hover={c.hover2}
              style={{
                flexGrow: 1,
                flexBasis: '20%',
                minHeight: 44,
                borderRadius: 8,
                backgroundColor: c.field,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <T s={14} w="500">
                {key}
              </T>
            </Btn>
          ))}
        </View>
      </View>
    </Layer>
  )
}
