import { View } from 'react-native'
import type { ReactNode } from 'react'
import { useHost } from '../host'
import { canInline, InlineMedia } from './Inline'
import { kindOf } from './kind'
import { LocalFile } from './LocalFile'
import { PlainFile } from './PlainFile'
import type { FileBlock } from './types'

function WebMedia({ block, caption }: { block: FileBlock; caption: ReactNode }): React.JSX.Element {
  return (
    <View testID="file-media">
      <InlineMedia kind={kindOf(block.mime)} fileId={block.fileId} name={block.name} />
      {caption}
    </View>
  )
}

export function Attachment({ block, own, caption }: { block: FileBlock; own: boolean; caption: ReactNode }): React.JSX.Element {
  const { files } = useHost()
  if (files !== undefined) return <LocalFile block={block} own={own} caption={caption} />
  const kind = kindOf(block.mime)
  if (canInline(kind)) return <WebMedia block={block} caption={caption} />
  return <PlainFile block={block} own={own} caption={caption} />
}
