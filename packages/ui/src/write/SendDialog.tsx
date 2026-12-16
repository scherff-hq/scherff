import { useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { Animate } from '../ui/Animate'
import { SendBox } from './SendBox'
import { useUploadControl, useUploads } from './context'

export function SendDialog(): React.JSX.Element | null {
  const snap = useUploads()
  const upload = useUploadControl()
  const open = snap.dialog !== undefined
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') upload.close(true)
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, upload])
  if (!open) return null
  return (
    <Animate name="dialogFade" testID="senddlg" role="dialog" style={styles.layer}>
      <Pressable
        testID="sd-backdrop"
        aria-label={ui('upload.cancel')}
        onPress={() => {
          upload.close(true)
        }}
        style={styles.backdrop}
      />
      <View style={styles.center}>
        <SendBox />
      </View>
    </Animate>
  )
}

const styles = StyleSheet.create({
  layer: { position: 'fixed' as never, top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', pointerEvents: 'box-none' },
})
