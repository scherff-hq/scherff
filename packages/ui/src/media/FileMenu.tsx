import { ui } from '@scherff/client'
import { Modal, Pressable, StyleSheet, View } from 'react-native'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import type { IconProps } from '../ui/Icon'
import { useSafeInsets } from '../ui/safe'
import { Txt } from '../ui/Txt'
import type { FileAction } from './actions'

const ITEMS: { action: FileAction; icon: IconProps['name']; label: 'files.open' | 'files.save' | 'files.share' }[] = [
  { action: 'open', icon: 'eye', label: 'files.open' },
  { action: 'save', icon: 'download', label: 'files.save' },
  { action: 'share', icon: 'share', label: 'files.share' },
]

export interface FileMenuProps {
  name: string
  onPick: (action: FileAction) => void
  onClose: () => void
}

export function FileMenu({ name, onPick, onClose }: FileMenuProps): React.JSX.Element {
  const insets = useSafeInsets()
  return (
    <Modal transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View testID="file-menu" style={styles.layer}>
        <Pressable accessibilityLabel={ui('viewer.close')} aria-label={ui('viewer.close')} onPress={onClose} style={styles.backdrop} />
        <View style={[styles.sheet, { paddingBottom: 12 + insets.bottom }]}>
          <Txt numberOfLines={1} style={styles.title}>
            {name}
          </Txt>
          {ITEMS.map((item) => (
            <Pressable
              key={item.action}
              testID={`file-menu-${item.action}`}
              role="button"
              accessibilityLabel={ui(item.label)}
              aria-label={ui(item.label)}
              onPress={() => {
                onClose()
                onPick(item.action)
              }}
              style={styles.item}
            >
              <Icon color={tokens.color.text} name={item.icon} size={22} width={1.8} />
              <Txt>{ui(item.label)}</Txt>
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  layer: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  sheet: {
    backgroundColor: tokens.color.panel,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: 8,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  title: { color: tokens.color.dim, paddingHorizontal: 20, paddingVertical: 10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, paddingVertical: 14 },
})
