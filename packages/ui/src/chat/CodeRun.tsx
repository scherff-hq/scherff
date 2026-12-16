import { Pressable, StyleSheet } from 'react-native'
import { ui } from '@scherff/client'
import { slopFor } from '../list/touch'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { useBubble } from './bubble-context'
import { useChatHooks } from './hooks'

const BUTTON_SIZE = 28
const ICON_SIZE = 16
const ICON_WIDTH = 1.7
const OFFSET = 4
const GAP = 8

export const RUN_INSET = BUTTON_SIZE + OFFSET + GAP

export function useCodeRun(line: string | undefined): (() => void) | undefined {
  const { run } = useChatHooks()
  if (run === undefined || line === undefined) return undefined
  return () => {
    run(line)
  }
}

export function CodeRun({ press }: { press: () => void }): React.JSX.Element {
  const { own } = useBubble()
  const label = ui('terminal.run')
  return (
    <Pressable
      testID="code-run"
      role="button"
      accessibilityLabel={label}
      aria-label={label}
      onPress={press}
      hitSlop={slopFor(BUTTON_SIZE)}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Icon name="play" size={ICON_SIZE} width={ICON_WIDTH} color={own ? tokens.color.onSel : tokens.color.accentL} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    top: OFFSET,
    right: OFFSET,
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    borderRadius: BUTTON_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.hover,
  },
  pressed: { opacity: 0.6 },
})
