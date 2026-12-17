import { fileSize, ui } from '@scherff/client'
import { Image, Pressable, StyleSheet, View } from 'react-native'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useHost } from '../host'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { usePosterUrl } from '../ui/usePosterUrl'
import { useFileActions } from './actions'
import type { FileActions } from './actions'
import { FileMenu } from './FileMenu'
import { FileRow } from './FileRow'
import { FullPlayer } from './FullPlayer'
import { kindOf } from './kind'
import { Ring } from './Ring'
import { useTransfer } from './transfers'
import type { Transfer } from './transfers'
import type { FileBlock } from './types'

const BADGE = 46
const POSTER_BLUR = 16

function progressOf(state: Transfer, size: number): number {
  if (state.status !== 'loading') return 0
  const total = state.total > 0 ? state.total : size
  return total > 0 ? state.received / total : 0
}

function subOf(state: Transfer, block: FileBlock): string {
  if (state.status !== 'loading') return fileSize(block.size)
  return ui('files.progress', { done: fileSize(state.received), total: fileSize(state.total > 0 ? state.total : block.size) })
}

function Glyph({ state, block }: { state: Transfer; block: FileBlock }): React.JSX.Element {
  const kind = kindOf(block.mime)
  if (state.status === 'loading') {
    return (
      <View testID="file-loading" style={styles.glyph}>
        <Ring progress={progressOf(state, block.size)} size={BADGE} color={tokens.color.text} />
        <Icon color={tokens.color.text} name="close" size={20} width={2} />
      </View>
    )
  }
  if (state.status === 'idle') return <Icon color={tokens.color.text} name="download" size={24} width={1.8} />
  return <Icon color={tokens.color.text} name={kind === 'other' ? 'file' : 'play'} size={kind === 'other' ? 26 : 22} width={1.6} />
}

interface OverlaysProps {
  block: FileBlock
  ready: string | undefined
  player: boolean
  menu: boolean
  actions: FileActions
  onPlayer: (shown: boolean) => void
  onMenu: (shown: boolean) => void
}

function Overlays({ block, ready, player, menu, actions, onPlayer, onMenu }: OverlaysProps): React.JSX.Element {
  const kind = kindOf(block.mime)
  const { files } = useHost()
  return (
    <>
      {kind === 'audio' && player && ready !== undefined && files !== undefined ? (
        <View testID="audio-player" style={styles.audio}>
          <files.Player uri={ready} kind="audio" />
        </View>
      ) : null}
      {kind === 'video' && player && ready !== undefined ? (
        <FullPlayer
          uri={ready}
          name={block.name}
          onClose={() => {
            onPlayer(false)
          }}
        />
      ) : null}
      {menu ? (
        <FileMenu
          name={block.name}
          onPick={(action) => void actions.run(action)}
          onClose={() => {
            onMenu(false)
          }}
        />
      ) : null}
    </>
  )
}

function Poster({ fileId, ready }: { fileId: string; ready: boolean }): React.JSX.Element | null {
  const uri = usePosterUrl(fileId)
  if (uri === undefined) return null
  return <Image testID="video-poster" source={{ uri }} resizeMode="cover" {...(ready ? {} : { blurRadius: POSTER_BLUR })} style={StyleSheet.absoluteFill} />
}

export function LocalFile({ block, own, caption }: { block: FileBlock; own: boolean; caption: ReactNode }): React.JSX.Element {
  const kind = kindOf(block.mime)
  const state = useTransfer(block.fileId)
  const actions = useFileActions(block)
  const [player, setPlayer] = useState(false)
  const [menu, setMenu] = useState(false)
  const tap = async (): Promise<void> => {
    if (state.status === 'loading') {
      actions.cancel()
      return
    }
    if (kind === 'audio' && state.status === 'ready') {
      setPlayer((shown) => !shown)
      return
    }
    if (kind === 'other') {
      await actions.run('open')
      return
    }
    if ((await actions.ensure()) !== undefined) setPlayer(true)
  }
  const label = state.status === 'loading' ? ui('files.cancel') : block.name
  const ready = state.status === 'ready' ? state.uri : undefined
  const glyph = <Glyph state={state} block={block} />
  return (
    <View testID="file-link">
      <Pressable
        accessibilityLabel={label}
        aria-label={label}
        role="button"
        onPress={() => void tap()}
        onLongPress={() => {
          setMenu(true)
        }}
        style={kind === 'video' ? styles.tile : styles.row}
      >
        {kind === 'video' ? (
          <>
            <Poster fileId={block.fileId} ready={state.status === 'ready'} />
            <View style={styles.tileBadge}>{glyph}</View>
            <Txt style={styles.tileSub}>{subOf(state, block)}</Txt>
          </>
        ) : (
          <FileRow name={block.name} sub={subOf(state, block)} own={own} badge={glyph} />
        )}
      </Pressable>
      <Overlays block={block} ready={ready} player={player} menu={menu} actions={actions} onPlayer={setPlayer} onMenu={setMenu} />
      {caption}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  glyph: { width: BADGE, height: BADGE, alignItems: 'center', justifyContent: 'center' },
  tile: { width: 260, height: 146, borderRadius: 8, backgroundColor: '#101010', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  tileBadge: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(0, 0, 0, 0.6)', alignItems: 'center', justifyContent: 'center' },
  tileSub: { position: 'absolute', left: 10, bottom: 8, color: tokens.color.text, fontSize: 12, lineHeight: 16 },
  audio: { width: 260, height: 56, marginTop: 6, borderRadius: 8, overflow: 'hidden' },
})
