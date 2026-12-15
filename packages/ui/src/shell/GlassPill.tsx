import { StyleSheet, View } from 'react-native'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Spinner } from './Loader'

export function GlassPill({ testID, text }: { testID: string; text: string }): React.JSX.Element {
  return (
    <View role="status" testID={testID} style={styles.pill}>
      <Spinner color={tokens.color.glassText} />
      <Txt style={styles.text}>{text}</Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: tokens.color.glass,
    boxShadow: `0 2px 8px ${tokens.shadow.shadowStrong}`,
  },
  text: { color: tokens.color.glassText, fontSize: 13, lineHeight: 17 },
})
