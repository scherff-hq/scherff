import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { data as shown } from '@scherff/client'
import type { RunTone } from '@scherff/client'
import { anywhere } from '../chat/text-styles'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { More, useMore } from './rows'

export const TONE_COLOR: Record<RunTone, string | undefined> = {
  ok: tokens.color.live,
  warn: tokens.color.warn,
  error: tokens.color.err,
  neutral: undefined,
}

interface ItemRowProps {
  testID: 'alarm' | 'job'
  extra: Record<string, string>
  first: boolean
  titleID: string
  title: string
  value?: ReactNode
  children?: ReactNode
  facts: ReactNode
  actions: ReactNode
}

export function ItemRow({ testID, extra, first, titleID, title, value, children, facts, actions }: ItemRowProps): React.JSX.Element {
  const more = useMore()
  return (
    <View testID={testID} {...data(extra)} style={[styles.item, first && styles.first]}>
      <View style={styles.line}>
        <Txt testID={titleID} style={[styles.title, anywhere]}>
          {shown(title)}
        </Txt>
        {value}
        <More name={title} open={more.open} onPress={more.toggle} />
      </View>
      {children === undefined ? null : <View style={styles.body}>{children}</View>}
      {more.open ? (
        <View testID={`${testID}-extra`} style={styles.extra}>
          <View style={styles.facts}>{facts}</View>
          <View style={styles.actions}>{actions}</View>
        </View>
      ) : null}
    </View>
  )
}

export const itemText = StyleSheet.create({
  value: { fontSize: 13, lineHeight: 17.0625, flexShrink: 0, fontVariant: ['tabular-nums'] },
  sub: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
})

const styles = StyleSheet.create({
  item: { borderTopWidth: 1, borderTopColor: tokens.color.line, paddingVertical: 7 },
  first: { borderTopWidth: 0 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  title: { fontWeight: '500', flex: 1, minWidth: 0 },
  body: { gap: 4, paddingRight: 38 },
  extra: { gap: 8, paddingTop: 8, paddingBottom: 4 },
  facts: { gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
})
