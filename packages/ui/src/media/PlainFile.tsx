import { fileSize } from '@scherff/client'
import { Pressable, StyleSheet, View } from 'react-native'
import type { ReactNode } from 'react'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { useDownload } from '../viewer/use-download'
import { FileRow } from './FileRow'
import type { FileBlock } from './types'

export function PlainFile({ block, own, caption }: { block: FileBlock; own: boolean; caption: ReactNode }): React.JSX.Element {
  const download = useDownload()
  return (
    <View testID="file-link">
      <Pressable
        accessibilityLabel={block.name}
        aria-label={block.name}
        role="link"
        onPress={() => {
          download(block.fileId, block.name)
        }}
        style={styles.row}
      >
        <FileRow name={block.name} sub={fileSize(block.size)} own={own} badge={<Icon color={tokens.color.text} name="file" size={26} width={1.6} />} />
      </Pressable>
      {caption}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
})
