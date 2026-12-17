import { StyleSheet, Text, View } from 'react-native'
import type { ReactNode } from 'react'
import { tokens } from '../theme/tokens'
import { text } from '../chat/text-styles'

export interface FileRowProps {
  name: string
  sub: string
  own: boolean
  badge: ReactNode
}

export function FileRow({ name, sub, own, badge }: FileRowProps): React.JSX.Element {
  return (
    <>
      <View style={[styles.badge, { backgroundColor: own ? tokens.color.glass : tokens.color.accent }]}>{badge}</View>
      <View style={styles.grow}>
        <Text selectable style={[text.body, text.bold, own && { color: tokens.color.onSel }]}>
          {name}
        </Text>
        <Text style={styles.sub}>{sub}</Text>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  badge: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  sub: { color: tokens.color.fileSub, fontFamily: tokens.font.family, fontSize: 13, lineHeight: 17 },
})
