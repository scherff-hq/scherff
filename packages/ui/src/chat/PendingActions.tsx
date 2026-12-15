import { ui } from '@scherff/client'
import { Pressable, StyleSheet, Text } from 'react-native'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'

const SLOP = { top: 14, bottom: 14, left: 6, right: 6 } as const

export function PendingFailed({ itemKey }: { itemKey: number }) {
  const { outbox } = useSession()
  return (
    <>
      <Text style={[styles.text, { color: tokens.color.err }]}>{ui('chat.not_sent')}</Text>
      <Pressable
        testID="retry"
        accessibilityLabel={ui('chat.retry')}
        accessibilityRole="button"
        hitSlop={SLOP}
        onPress={() => {
          outbox.retry(itemKey)
        }}
      >
        <Text style={[styles.text, styles.retry]}>{ui('chat.retry')}</Text>
      </Pressable>
      <Pressable
        testID="discard"
        accessibilityLabel={ui('chat.cancel')}
        accessibilityRole="button"
        hitSlop={SLOP}
        onPress={() => {
          outbox.discard(itemKey)
        }}
      >
        <Icon color={tokens.color.metaOut} name="close" size={12} />
      </Pressable>
    </>
  )
}

const styles = StyleSheet.create({
  text: { fontFamily: tokens.font.family, fontSize: 12, lineHeight: 16 },
  retry: { color: tokens.color.metaOut, textDecorationLine: 'underline' },
})
