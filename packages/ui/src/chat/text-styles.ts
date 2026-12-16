import { Platform, StyleSheet } from 'react-native'
import { tokens } from '../theme/tokens'

export const MONO = Platform.select({ web: 'ui-monospace, SFMono-Regular, Menlo, monospace', default: 'monospace' })

export const anywhere = { overflowWrap: 'anywhere' } as never

export const text = StyleSheet.create({
  body: { color: tokens.color.text, fontFamily: tokens.font.family, fontSize: 16, lineHeight: 21 },
  dim: { color: tokens.color.dim, fontFamily: tokens.font.family, fontSize: 14, lineHeight: 19 },
  bold: { fontFamily: tokens.font.family, fontWeight: '600' },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through' },
  mono: { color: tokens.color.text, fontFamily: MONO, fontSize: 13, lineHeight: 18 },
})
