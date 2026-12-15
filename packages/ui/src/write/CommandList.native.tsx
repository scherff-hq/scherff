import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useWindowDimensions } from 'react-native'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { useComposer, useComposerControl } from './context'

export function CommandList(): React.JSX.Element | null {
  const snap = useComposer()
  const control = useComposerControl()
  const height = useWindowDimensions().height
  if (!snap.menuOpen || snap.commands.length === 0) return null
  return (
    <View testID="cmdlist" style={[styles.list, { maxHeight: height * 0.4 }]}>
      <ScrollView keyboardShouldPersistTaps="always">
        {snap.commands.map((command, index) => (
          <Pressable
            key={command.name}
            testID="cmd"
            role="button"
            onPress={() => {
              control.pick(index)
            }}
            style={[styles.row, index === snap.picked && styles.current]}
          >
            <Txt style={styles.name}>{command.name}</Txt>
            <Txt numberOfLines={1} style={styles.desc}>
              {command.description}
            </Txt>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  list: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: '100%',
    padding: 6,
    borderRadius: 12,
    backgroundColor: tokens.color.menu,
    boxShadow: `0 6px 24px ${tokens.shadow.shadowStrong}`,
    zIndex: 6,
  },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 12, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 8 },
  current: { backgroundColor: tokens.color.hover },
  name: { fontWeight: '600', color: tokens.color.accentL },
  desc: { flex: 1, minWidth: 0, color: tokens.color.dim, fontSize: 14 },
})
