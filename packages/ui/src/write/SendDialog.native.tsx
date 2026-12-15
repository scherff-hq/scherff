import { Modal, Pressable, StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { KeyboardFrame } from '../chat/KeyboardFrame'
import { useSafeInsets } from '../ui/safe'
import { SendBox } from './SendBox'
import { useUploadControl, useUploads } from './context'

export function SendDialog(): React.JSX.Element | null {
  const snap = useUploads()
  const upload = useUploadControl()
  const insets = useSafeInsets()
  if (snap.dialog === undefined) return null
  return (
    <Modal
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={() => {
        upload.close(true)
      }}
    >
      <View style={styles.layer}>
        <Pressable
          testID="sd-backdrop"
          accessibilityLabel={ui('upload.cancel')}
          onPress={() => {
            upload.close(true)
          }}
          style={styles.backdrop}
        />
        <KeyboardFrame>
          <View
            style={[styles.center, { paddingTop: 16 + insets.top, paddingBottom: 16 + insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}
          >
            <SendBox />
          </View>
        </KeyboardFrame>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  layer: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', pointerEvents: 'box-none' },
})
