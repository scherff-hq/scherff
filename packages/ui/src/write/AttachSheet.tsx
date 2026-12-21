import { useState } from 'react'
import { Animated, FlatList, Image, Modal, PanResponder, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native'
import { SEND_FILES_MAX } from '@scherff/sdk/browser'
import { ui } from '@scherff/client'
import type { IconName, Shown } from '@scherff/client'
import { KeyboardFrame } from '../chat/KeyboardFrame'
import { useHost } from '../host'
import type { Gallery, GalleryItem, PickedFile } from '../host'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { data } from '../ui/data'
import { Icon } from '../ui/Icon'
import { useSafeInsets } from '../ui/safe'
import { Txt } from '../ui/Txt'
import { useComposerControl, useUploadControl } from './context'
import { useFieldSize } from './field-size'
import { RoundButton } from './RoundButton'
import { useGallery } from './use-gallery'
import type { Recent } from './use-gallery'

const COLUMNS = 3
const GAP = 2
const HALF = 0.6
const FULL = 0.94
const PULL = 60

interface Cell {
  id: string
  item?: GalleryItem
}

const CAMERA: Cell = { id: 'camera' }

function Choice({ testID, icon, color, label, onPress }: { testID: string; icon: IconName; color: string; label: Shown; onPress: () => void }) {
  return (
    <Pressable testID={testID} role="button" accessibilityLabel={label} aria-label={label} onPress={onPress} style={styles.choice}>
      <View style={[styles.choiceIcon, { backgroundColor: color }]}>
        <Icon color="#ffffff" name={icon} size={24} />
      </View>
      <Txt style={styles.choiceText}>{label}</Txt>
    </Pressable>
  )
}

function Tile({ item, order, side, onPress }: { item: GalleryItem; order: number; side: number; onPress: () => void }) {
  const chosen = order > 0
  return (
    <Pressable
      testID="gallery-item"
      {...data({ order: String(order) })}
      role="checkbox"
      aria-checked={chosen}
      accessibilityLabel={item.name}
      onPress={onPress}
      style={[styles.tile, { width: side, height: side }]}
    >
      <Image source={{ uri: item.uri }} resizeMode="cover" resizeMethod="resize" style={[styles.fill, chosen && styles.shrunk]} />
      {item.durationMs === undefined ? null : (
        <View style={styles.duration}>
          <Icon color="#ffffff" name="play" size={10} />
          <Txt style={styles.durationText}>{clock(item.durationMs)}</Txt>
        </View>
      )}
      <View style={[styles.mark, chosen && styles.marked]}>{chosen ? <Txt style={styles.markText}>{String(order)}</Txt> : null}</View>
    </Pressable>
  )
}

function clock(ms: number): string {
  const seconds = Math.round(ms / 1000)
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`
}

function Notice({ text, action, onPress }: { text: Shown; action?: Shown; onPress?: () => void }) {
  return (
    <View testID="gallery-notice" style={styles.notice}>
      <Txt style={styles.noticeText}>{text}</Txt>
      {action === undefined ? null : (
        <Pressable testID="gallery-ask" role="button" onPress={onPress} style={styles.noticeButton}>
          <Txt style={styles.noticeAction}>{action}</Txt>
        </Pressable>
      )}
    </View>
  )
}

function noticeOf(recent: Recent): React.JSX.Element | null {
  if (recent.access === 'denied') return <Notice text={ui('attach.denied')} action={ui('attach.allow')} onPress={recent.ask} />
  if (recent.access === 'some') return <Notice text={ui('attach.some')} action={ui('attach.change')} onPress={recent.ask} />
  return recent.loaded && recent.items.length === 0 ? <Notice text={ui('attach.empty')} /> : null
}

function useHeight(onClose: () => void) {
  const { height } = useWindowDimensions()
  const [share] = useState(() => new Animated.Value(HALF))
  const [full, setFull] = useState(false)
  const grow = (next: boolean): void => {
    if (full === next) return
    setFull(next)
    Animated.timing(share, { toValue: next ? FULL : HALF, duration: motion.fast, useNativeDriver: false }).start()
  }
  const pull = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderRelease: (_event, { dy }) => {
      if (dy < -PULL) grow(true)
      else if (dy > PULL && full) grow(false)
      else if (dy > PULL) onClose()
    },
  })
  return { style: { height: Animated.multiply(share, height) }, grow, handle: pull.panHandlers }
}

function CaptionRow({ count, caption, onChange, onSend }: { count: number; caption: string; onChange: (text: string) => void; onSend: () => void }) {
  const size = useFieldSize()
  return (
    <View testID="attach-send-row" style={styles.captionRow}>
      <TextInput
        testID="attach-caption"
        multiline
        {...size.props}
        value={caption}
        onChangeText={onChange}
        onContentSizeChange={size.onContentSizeChange}
        placeholder={ui('upload.caption')}
        placeholderTextColor={tokens.color.dim}
        accessibilityLabel={ui('upload.caption')}
        style={[styles.caption, size.style]}
      />
      <View>
        <RoundButton testID="attach-send" label={ui('upload.send')} onPress={onSend} background={tokens.color.accent}>
          <Icon color={tokens.color.onAccent} name="send" size={20} width={1.7} />
        </RoundButton>
        <View style={styles.count}>
          <Txt testID="attach-count" style={styles.countText}>
            {String(count)}
          </Txt>
        </View>
      </View>
    </View>
  )
}

function useSheet(gallery: Gallery, onClose: () => void) {
  const composer = useComposerControl()
  const upload = useUploadControl()
  const [warning, setWarning] = useState<Shown | undefined>(undefined)
  const editing = composer.snapshot().kind === 'edit'
  const [caption, setCaption] = useState(() => (editing ? '' : composer.snapshot().text))
  const [chosen, setChosen] = useState<GalleryItem[]>([])
  const keep = (): void => {
    if (!editing) composer.change(caption)
  }
  const close = (): void => {
    keep()
    onClose()
  }
  const take = async (open: () => Promise<PickedFile[]>): Promise<void> => {
    let picked: PickedFile[]
    setWarning(undefined)
    try {
      picked = await open()
    } catch {
      setWarning(ui('attach.failed'))
      return
    }
    if (picked.length === 0) return
    close()
    upload.open([...chosen, ...picked])
  }
  return {
    warning,
    caption,
    setCaption,
    chosen,
    close,
    take,
    toggle: (item: GalleryItem): void => {
      if (chosen.some((other) => other.id === item.id)) setChosen(chosen.filter((other) => other.id !== item.id))
      else if (chosen.length >= SEND_FILES_MAX) setWarning(ui('attach.limit', { count: SEND_FILES_MAX }))
      else setChosen([...chosen, item])
    },
    capture: (): void => {
      void take(async () => {
        const shot = await gallery.capture()
        if (shot === 'denied') setWarning(ui('attach.camera_denied'))
        return shot === undefined || shot === 'denied' ? [] : [shot]
      })
    },
    send: (): void => {
      if (!editing) composer.change('')
      onClose()
      upload.send(chosen, caption)
    },
  }
}

type Sheet = ReturnType<typeof useSheet>

function Choices({ gallery, sheet }: { gallery: Gallery; sheet: Sheet }): React.JSX.Element {
  const host = useHost()
  const pick = (): void => {
    void sheet.take(() => gallery.pick())
  }
  const documents = (): void => {
    void sheet.take(() => host.pickFiles({ multiple: true }))
  }
  return (
    <View style={styles.choices}>
      <Choice testID="attach-gallery" icon="image" color="#7f66ff" label={ui('attach.gallery')} onPress={pick} />
      <Choice testID="attach-camera" icon="camera" color="#e0457b" label={ui('attach.camera')} onPress={sheet.capture} />
      <Choice testID="attach-document" icon="file" color="#3b82f6" label={ui('attach.document')} onPress={documents} />
    </View>
  )
}

function Grid({ sheet, recent, onScroll }: { sheet: Sheet; recent: Recent; onScroll: () => void }): React.JSX.Element {
  const insets = useSafeInsets()
  const { width } = useWindowDimensions()
  const side = Math.floor((width - insets.left - insets.right - GAP * (COLUMNS - 1)) / COLUMNS)
  const cells: Cell[] = [CAMERA, ...recent.items.map((item) => ({ id: item.id, item }))]
  const cell = ({ item: { item } }: { item: Cell }): React.JSX.Element =>
    item === undefined ? (
      <Pressable
        testID="gallery-camera"
        role="button"
        accessibilityLabel={ui('attach.camera')}
        onPress={sheet.capture}
        style={[styles.tile, styles.cameraTile, { width: side, height: side }]}
      >
        <Icon color={tokens.color.text} name="camera" size={32} />
      </Pressable>
    ) : (
      <Tile
        item={item}
        order={sheet.chosen.findIndex((other) => other.id === item.id) + 1}
        side={side}
        onPress={() => {
          sheet.toggle(item)
        }}
      />
    )
  return (
    <FlatList
      testID="gallery-list"
      data={cells}
      extraData={sheet.chosen}
      numColumns={COLUMNS}
      keyExtractor={(found) => found.id}
      renderItem={cell}
      columnWrapperStyle={styles.columns}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      onScrollBeginDrag={onScroll}
      onEndReached={recent.more}
      style={styles.grid}
    />
  )
}

export function AttachSheet({ gallery, onClose }: { gallery: Gallery; onClose: () => void }): React.JSX.Element {
  const sheet = useSheet(gallery, onClose)
  const recent = useGallery(gallery)
  const insets = useSafeInsets()
  const { style, grow, handle } = useHeight(sheet.close)
  const sides = { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={sheet.close}>
      <KeyboardFrame>
        <View style={styles.layer}>
          <Pressable testID="attach-backdrop" accessibilityLabel={ui('upload.cancel')} onPress={sheet.close} style={styles.backdrop} />
          <Animated.View testID="attach-sheet" style={[styles.sheet, sides, style]}>
            <View testID="attach-handle" {...handle} style={styles.handleArea}>
              <View style={styles.handle} />
            </View>
            <Choices gallery={gallery} sheet={sheet} />
            {sheet.warning === undefined ? noticeOf(recent) : <Notice text={sheet.warning} />}
            <Grid
              sheet={sheet}
              recent={recent}
              onScroll={() => {
                grow(true)
              }}
            />
            {sheet.chosen.length === 0 ? null : (
              <CaptionRow count={sheet.chosen.length} caption={sheet.caption} onChange={sheet.setCaption} onSend={sheet.send} />
            )}
          </Animated.View>
        </View>
      </KeyboardFrame>
    </Modal>
  )
}

const styles = StyleSheet.create({
  layer: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  sheet: { maxHeight: '100%', borderTopLeftRadius: 18, borderTopRightRadius: 18, backgroundColor: tokens.color.panel, overflow: 'hidden' },
  handleArea: { alignItems: 'center', paddingTop: 10, paddingBottom: 14 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: tokens.color.swOff },
  choices: { flexDirection: 'row', justifyContent: 'space-evenly', paddingBottom: 14 },
  choice: { alignItems: 'center', gap: 6, minWidth: 84 },
  choiceIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  choiceText: { fontSize: 13, lineHeight: 17, color: tokens.color.text },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 16 },
  noticeText: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: tokens.color.dim },
  noticeButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  noticeAction: { fontSize: 14, lineHeight: 18, fontWeight: '600', color: tokens.color.accentL },
  grid: { flex: 1, minHeight: 0 },
  list: { gap: GAP },
  columns: { gap: GAP },
  tile: { backgroundColor: tokens.color.field, overflow: 'hidden' },
  cameraTile: { alignItems: 'center', justifyContent: 'center' },
  fill: { width: '100%', height: '100%' },
  shrunk: { transform: [{ scale: 0.86 }], borderRadius: 10 },
  duration: { position: 'absolute', left: 6, bottom: 5, flexDirection: 'row', alignItems: 'center', gap: 3 },
  durationText: { color: '#ffffff', fontSize: 12, lineHeight: 15 },
  mark: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
  },
  marked: { backgroundColor: tokens.color.accent },
  markText: { color: '#ffffff', fontSize: 12, lineHeight: 15, fontWeight: '700' },
  captionRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 8 },
  caption: {
    flex: 1,
    minWidth: 0,
    borderWidth: 0,
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: tokens.color.field,
    color: tokens.color.text,
    fontFamily: tokens.font.family,
    fontSize: tokens.font.size,
    lineHeight: tokens.font.size * 1.35,
    textAlignVertical: 'top',
  },
  count: {
    position: 'absolute',
    top: -6,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.live,
    pointerEvents: 'none',
  },
  countText: { color: '#000000', fontSize: 12, lineHeight: 15, fontWeight: '700' },
})
