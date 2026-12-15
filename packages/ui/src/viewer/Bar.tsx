import { StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { useSafeInsets } from '../ui/safe'
import { Txt } from '../ui/Txt'
import { Download } from './Download'
import { IconButton } from './IconButton'

export interface BarProps {
  name: string
  sub: string
  count: string | undefined
  fileId: string
  onClose: () => void
}

const WHITE = '#ffffff'
const SUB = 'rgba(255, 255, 255, 0.7)'

export function Bar({ name, sub, count, fileId, onClose }: BarProps): React.JSX.Element {
  const safe = useSafeInsets()
  return (
    <View testID="viewer-bar" style={[styles.bar, { height: 56 + safe.top, paddingTop: safe.top, paddingLeft: 20 + safe.left, paddingRight: 12 + safe.right }]}>
      <View style={styles.info}>
        <Txt testID="viewer-name" numberOfLines={1} style={styles.name}>
          {name}
        </Txt>
        <Txt style={styles.sub}>
          <Txt testID="viewer-sub" style={styles.sub}>
            {sub}
          </Txt>
          {count === undefined ? null : (
            <>
              <Txt style={styles.sub}>{' · '}</Txt>
              <Txt testID="viewer-count" style={styles.sub}>
                {count}
              </Txt>
            </>
          )}
        </Txt>
      </View>
      <View style={styles.actions}>
        <Download fileId={fileId} name={name} />
        <IconButton testID="viewer-close" label={ui('viewer.close')} name="close" onPress={onClose} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingLeft: 20,
    paddingRight: 12,
    backgroundImage: 'linear-gradient(rgba(0, 0, 0, 0.5), transparent)',
  } as never,
  info: { minWidth: 0, flexShrink: 1 },
  name: { color: WHITE, fontWeight: '600' },
  sub: { color: SUB, fontSize: 13, lineHeight: 13 * tokens.font.lineHeight },
  actions: { flexDirection: 'row', gap: 4, flexShrink: 0 },
})
