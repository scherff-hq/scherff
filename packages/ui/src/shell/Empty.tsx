import { StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'

export function Empty(): React.JSX.Element {
  return (
    <View style={styles.wrap}>
      <View testID="empty" style={styles.pill}>
        <Txt style={styles.text}>{ui('chat.empty')}</Txt>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pill: { paddingVertical: 4, paddingHorizontal: 14, borderRadius: 16, backgroundColor: tokens.color.glass },
  text: { color: tokens.color.glassText, fontSize: 14, lineHeight: 18 },
})
