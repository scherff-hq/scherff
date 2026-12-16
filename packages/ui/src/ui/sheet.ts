import { Platform, StyleSheet } from 'react-native'
import { tokens } from '../theme/tokens'

export function sheetStyles(maxWidth: number) {
  return StyleSheet.create({
    layer: {
      position: Platform.OS === 'web' ? ('fixed' as never) : 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 40,
      alignItems: 'center',
      justifyContent: 'flex-start',
      paddingVertical: 24,
      paddingHorizontal: 16,
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
      outlineWidth: 0,
    },
    layerNarrow: { paddingVertical: 0, paddingHorizontal: 0 },
    backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
    sheet: {
      width: '100%',
      maxWidth,
      maxHeight: '100%',
      flexShrink: 1,
      borderRadius: 14,
      backgroundColor: tokens.color.bg,
      boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)',
      overflow: 'hidden',
    },
    sheetNarrow: { height: '100%', maxWidth: '100%', borderRadius: 0, flexShrink: 0 },
  })
}
