import { createContext, useContext } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { TextStyle, ViewStyle } from 'react-native'
import { motion } from '../src/theme/motion'
import { tokens } from '../src/theme/tokens'

export const c = tokens.color

export interface Ui {
  fs: number
  width: number
  landscape: boolean
  keyboard: boolean
  setKeyboard: (value: boolean) => void
  toast: (text: string) => void
}

export const UiContext = createContext<Ui>({ fs: 1, width: 390, landscape: false, keyboard: false, setKeyboard: () => undefined, toast: () => undefined })
export const useUi = (): Ui => useContext(UiContext)

export const ICONS: Record<string, string> = {
  back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  search:
    'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  grid: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  send: 'M2.01 21L23 12 2.01 3 2 10l15 2-15 2z',
  attach: 'M16.5 6v11.5a4 4 0 0 1-8 0V5a2.5 2.5 0 0 1 5 0v10.5a1 1 0 0 1-2 0V6H10v9.5a2.5 2.5 0 0 0 5 0V5a4 4 0 0 0-8 0v12.5a5.5 5.5 0 0 0 11 0V6h-1.5z',
  chevron: 'M7.41 8.59L12 13.17l4.59-4.58L19 10l-7 7-7-7z',
  more: 'M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  folder: 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z',
  folderPlus: 'M20 6h-8l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm-1 8h-3v3h-2v-3h-3v-2h3V9h2v3h3v2z',
  pin: 'M16 9V4h1V2H7v2h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z',
  edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
  reply: 'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
  terminal: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm1.4 4L4 9.4 6.6 12 4 14.6 5.4 16 9.4 12 5.4 8zM11 15v2h6v-2h-6z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  eye: 'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  drag: 'M9 5h2v2H9zm4 0h2v2h-2zM9 11h2v2H9zm4 0h2v2h-2zM9 17h2v2H9zm4 0h2v2h-2z',
  mute: 'M4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm-1 7V3.5L18.5 9H13z',
  down: 'M7.41 8.59L12 13.17l4.59-4.58L19 10l-7 7-7-7z',
  download: 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z',
}

export function Icon({ name, size = 24, color = c.dim }: { name: string; size?: number; color?: string }) {
  const { fs } = useUi()
  const px = size * Math.min(fs, 1.3)
  return (
    <svg width={px} height={px} viewBox="0 0 24 24" fill={color} style={{ flexShrink: 0, display: 'block' }}>
      <path d={ICONS[name] ?? ''} />
    </svg>
  )
}

interface TProps {
  s?: number
  w?: TextStyle['fontWeight']
  color?: string
  lines?: number
  style?: TextStyle
  children?: ReactNode
}

export function T({ s = 16, w = '400', color = c.text, lines, style, children }: TProps) {
  const { fs } = useUi()
  return (
    <Text
      numberOfLines={lines}
      style={[{ fontFamily: tokens.font.family, fontSize: s * fs, lineHeight: s * fs * tokens.font.lineHeight, fontWeight: w, color }, style]}
    >
      {children}
    </Text>
  )
}

interface BtnProps {
  onPress?: () => void
  onLongPress?: () => void
  style?: ViewStyle
  hover?: string
  children?: ReactNode
  label?: string
}

export function Btn({ onPress, onLongPress, style, hover = c.hover, children, label }: BtnProps) {
  return (
    <Pressable
      accessibilityLabel={label}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={500}
      style={({ pressed }) => [style, pressed ? { backgroundColor: hover, transform: [{ scale: motion.pressScale }] } : null]}
    >
      {children}
    </Pressable>
  )
}

export function IconBtn({
  name,
  onPress,
  label,
  size = 44,
  color,
  bg,
}: {
  name: string
  onPress?: () => void
  label: string
  size?: number
  color?: string
  bg?: string
}) {
  const { fs } = useUi()
  const box = size * Math.min(fs, 1.3)
  return (
    <Btn
      onPress={onPress}
      label={label}
      style={{ width: box, height: box, borderRadius: box / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: bg }}
    >
      <Icon name={name} color={color} />
    </Btn>
  )
}

export function Avatar({ initials, index, size = 48, live }: { initials: string; index: number; size?: number; live?: boolean }) {
  const { fs } = useUi()
  const box = size * Math.min(fs, 1.4)
  const pair = tokens.avatar[index % tokens.avatar.length] ?? tokens.avatar[0]
  const circle: CSSProperties = {
    width: box,
    height: box,
    borderRadius: box / 2,
    background: `linear-gradient(135deg, ${pair?.[0] ?? '#fff'}, ${pair?.[1] ?? '#fff'})`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: c.avText,
    fontWeight: 500,
    fontSize: 17 * Math.min(fs, 1.4),
    fontFamily: tokens.font.family,
    flexShrink: 0,
  }
  return (
    <View style={{ width: box, height: box }}>
      <div style={circle}>{initials}</div>
      {live === true ? (
        <View
          style={{
            position: 'absolute',
            right: -1,
            bottom: -1,
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: c.live,
            borderWidth: 2,
            borderColor: c.panel,
          }}
        />
      ) : null}
    </View>
  )
}

export function Badge({ n, mute }: { n: number | string; mute?: boolean }) {
  return (
    <View
      style={{
        minWidth: 22,
        height: 22,
        paddingHorizontal: 7,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: mute === true ? c.badgeMute : c.accent,
      }}
    >
      <T s={13} w="500" color={c.onAccent}>
        {n}
      </T>
    </View>
  )
}

export const KEYFRAMES = `
@keyframes sheet-up{from{transform:translateY(100%)}to{transform:none}}
@keyframes rise-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes slide-in{from{opacity:0;transform:translateX(24px)}to{opacity:1;transform:none}}
@keyframes fade-in{from{opacity:0}to{opacity:1}}
@keyframes toast-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){*{animation-duration:.01ms !important}}
`

export function Anim({
  name,
  style,
  children,
}: {
  name: 'sheet-up' | 'rise-in' | 'slide-in' | 'fade-in' | 'toast-in'
  style?: CSSProperties
  children?: ReactNode
}) {
  return (
    <div style={{ animation: `${name} ${String(motion.med)}ms ${motion.easeCss} both`, display: 'flex', flexDirection: 'column', ...style }}>{children}</div>
  )
}
