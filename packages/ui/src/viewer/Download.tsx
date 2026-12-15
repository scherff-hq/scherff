import { ui } from '@scherff/client'
import { IconButton } from './IconButton'
import { useDownload } from './use-download'

export function Download({ fileId, name }: { fileId: string; name: string }): React.JSX.Element {
  const download = useDownload()
  return (
    <IconButton
      testID="viewer-download"
      label={ui('viewer.download')}
      name="download"
      onPress={() => {
        download(fileId, name)
      }}
    />
  )
}
