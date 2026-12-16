import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { ui } from '@scherff/client'
import { useComposer, useComposerControl, WriteProvider } from '../write/context'
import { enterProps } from '../write/input'
import { hoveredOf } from '../list/touch'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'

function Field(): React.JSX.Element {
  const snap = useComposer()
  const control = useComposerControl()
  return (
    <View testID="santral-reply" style={styles.row}>
      <TextInput
        testID="santral-reply-input"
        value={snap.text}
        onChangeText={control.change}
        placeholder={ui('chat.input')}
        placeholderTextColor={tokens.color.dim}
        accessibilityLabel={ui('chat.input')}
        underlineColorAndroid="transparent"
        {...enterProps(control.key, control.submit)}
        style={styles.input}
      />
      <Pressable
        testID="santral-reply-send"
        role="button"
        aria-label={ui('chat.send')}
        accessibilityLabel={ui('chat.send')}
        onPress={control.submit}
        style={(state) => [styles.send, hoveredOf(state) && styles.hot]}
      >
        <Icon color={tokens.color.onAccent} name="send" size={20} width={1.7} />
      </Pressable>
    </View>
  )
}

export function ControlReply({ id }: { id: string }): React.JSX.Element {
  return (
    <WriteProvider tag={id}>
      <Field />
    </WriteProvider>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tokens.color.line,
    color: tokens.color.text,
    fontFamily: tokens.font.family,
    fontSize: tokens.font.size,
    outlineWidth: 0,
  },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: tokens.color.accent },
  hot: { opacity: 0.85 },
})
