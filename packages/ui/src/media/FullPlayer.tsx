import { ui } from '@scherff/client'
import { Modal, StyleSheet, View } from 'react-native'
import { useHost } from '../host'
import { tokens } from '../theme/tokens'
import { useSafeInsets } from '../ui/safe'
import { Txt } from '../ui/Txt'
import { IconButton } from '../viewer/IconButton'

export interface FullPlayerProps {
  uri: string
  name: string
  onClose: () => void
}

export function FullPlayer({ uri, name, onClose }: FullPlayerProps): React.JSX.Element | null {
  const { files } = useHost()
  const insets = useSafeInsets()
  if (files === undefined) return null
  const { Player } = files
  return (
    <Modal statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View testID="full-player" style={styles.layer}>
        <View style={[styles.bar, { paddingTop: insets.top, paddingLeft: 20 + insets.left, paddingRight: 12 + insets.right, height: 56 + insets.top }]}>
          <Txt numberOfLines={1} style={styles.name}>
            {name}
          </Txt>
          <IconButton testID="player-close" label={ui('files.close_player')} name="close" onPress={onClose} />
        </View>
        <View style={styles.stage}>
          <Player uri={uri} kind="video" />
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  layer: { flex: 1, backgroundColor: tokens.color.bg },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  name: { color: '#ffffff', fontWeight: '600', flexShrink: 1 },
  stage: { flex: 1 },
})
