import { previewOf, ui } from '@scherff/client'
import { Pressable, StyleSheet, View } from 'react-native'
import { useLayout } from '../layout'
import { useAppState } from '../session'
import { fade, hoveredOf, slopFor } from '../list/touch'
import { floating } from '../shell/floating'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { useComposer, useComposerControl } from './context'

export function ContextBar(): React.JSX.Element | null {
  const snap = useComposer()
  const control = useComposerControl()
  const locale = useAppState((state) => state.locale)
  const wide = useLayout().mode === 'wide'
  if (snap.target === undefined) return null
  const editing = snap.kind === 'edit'
  return (
    <Animate name="contextRise" testID="ctx" style={[styles.bar, { paddingLeft: wide ? floating.wide.contextPaddingLeft : 4 }]}>
      <View testID="ctx-rule" style={styles.rule} />
      <Txt testID="ctx-label" style={styles.label}>
        {ui(editing ? 'chat.editing' : 'chat.replying')}
      </Txt>
      <Txt testID="ctx-preview" numberOfLines={1} style={styles.preview}>
        {previewOf(snap.target, locale)}
      </Txt>
      <Pressable
        testID="ctx-cancel"
        role="button"
        accessibilityLabel={ui('chat.cancel')}
        aria-label={ui('chat.cancel')}
        onPress={control.cancel}
        hitSlop={slopFor(30)}
        style={(state) => [styles.cancel, fade('background-color', motion.transitions.control[0]?.duration ?? 0, 'ease'), hoveredOf(state) && styles.hot]}
      >
        {(state) => <Icon color={hoveredOf(state) ? tokens.color.text : tokens.color.dim} name="close" size={20} />}
      </Pressable>
    </Animate>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 6,
    paddingBottom: 6,
    paddingRight: 12,
    borderBottomWidth: 1,
    borderBottomColor: tokens.color.line,
  },
  rule: { alignSelf: 'stretch', width: 2, borderRadius: 1, backgroundColor: tokens.color.accentL },
  label: { color: tokens.color.accentL, fontSize: 14, lineHeight: 18, fontWeight: '700' },
  preview: { flex: 1, minWidth: 0, color: tokens.color.dim, fontSize: 14, lineHeight: 18 },
  cancel: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  hot: { backgroundColor: tokens.color.hover },
})
