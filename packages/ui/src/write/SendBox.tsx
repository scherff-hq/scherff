import { useRef } from 'react'
import type { ComponentRef } from 'react'
import { Image, Platform, Pressable, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native'
import { fileSize, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import { fade, hoveredOf } from '../list/touch'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { useFieldSize } from './field-size'
import { enterProps } from './input'
import { useUploadControl, useUploads } from './context'
import { SendGrid } from './SendGrid'
import type { SendItem } from './upload-control'

function titleOf(items: SendItem[]): Shown {
  const [only] = items
  if (items.length === 1 && only !== undefined) return ui(only.image ? 'upload.title_image' : 'upload.title_file')
  return ui('upload.title_many', { count: items.length })
}

function Tile({ item }: { item: SendItem }): React.JSX.Element {
  const upload = useUploadControl()
  return (
    <View testID="sd-item" style={[styles.item, item.image ? styles.itemImage : styles.itemFile]}>
      {item.image ? (
        <Image testID="sd-image" accessibilityLabel={item.file.name} source={{ uri: item.file.uri }} resizeMode="cover" style={styles.image} />
      ) : (
        <>
          <Icon color={tokens.color.text} name="file" size={24} width={1.6} />
          <View style={styles.details}>
            <Txt testID="sd-name" style={styles.name}>
              {item.file.name}
            </Txt>
            <Txt testID="sd-size" style={styles.size}>
              {fileSize(item.file.size)}
            </Txt>
          </View>
        </>
      )}
      <Pressable
        testID="sd-remove"
        role="button"
        accessibilityLabel={ui('upload.remove')}
        aria-label={ui('upload.remove')}
        onPress={() => {
          upload.remove(item.id)
        }}
        style={styles.remove}
      >
        <Icon color="#ffffff" name="close" size={14} />
      </Pressable>
    </View>
  )
}

function FootButton({ testID, label, onPress, primary }: { testID: string; label: Shown; onPress: () => void; primary?: boolean }): React.JSX.Element {
  return (
    <Pressable
      testID={testID}
      role="button"
      onPress={onPress}
      style={(state) => [
        styles.foot,
        fade('background-color', motion.transitions.control[0]?.duration ?? 0, 'ease'),
        primary === true ? styles.primary : hoveredOf(state) && styles.footHot,
      ]}
    >
      <Txt style={styles.footText}>{label}</Txt>
    </Pressable>
  )
}

export function SendBox(): React.JSX.Element | null {
  const snap = useUploads()
  const upload = useUploadControl()
  const ref = useRef<ComponentRef<typeof TextInput>>(null)
  const window = useWindowDimensions()
  const size = useFieldSize()
  if (snap.dialog === undefined) return null
  const { items, caption } = snap.dialog
  return (
    <Animate name="sendBoxPop" testID="sd-box" style={[styles.box, { width: Math.min(480, window.width * 0.92), maxHeight: window.height * 0.9 }]}>
      <Txt role="heading" aria-level={2} testID="sd-title" style={styles.title}>
        {titleOf(items)}
      </Txt>
      <SendGrid>
        {items.map((item) => (
          <Tile key={item.id} item={item} />
        ))}
      </SendGrid>
      <TextInput
        ref={ref}
        testID="sd-caption"
        multiline
        {...size.props}
        autoFocus
        value={caption}
        onChangeText={upload.caption}
        placeholder={ui('upload.caption')}
        placeholderTextColor={tokens.color.dim}
        onContentSizeChange={size.onContentSizeChange}
        {...enterProps(() => false, upload.confirm)}
        style={[styles.caption, Platform.OS !== 'web' && styles.captionPhone, size.style]}
      />
      <View style={styles.footer}>
        <FootButton
          testID="sd-cancel"
          label={ui('upload.cancel')}
          onPress={() => {
            upload.close(true)
          }}
        />
        <FootButton testID="sd-ok" label={ui('upload.send')} onPress={upload.confirm} primary />
      </View>
    </Animate>
  )
}

const styles = StyleSheet.create({
  box: {
    padding: 16,
    gap: 12,
    borderRadius: 14,
    backgroundColor: tokens.color.panel,
    boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)',
    flexDirection: 'column',
    flexShrink: 1,
  },
  title: { fontSize: 18, fontWeight: '600', lineHeight: 24 },
  item: { position: 'relative', flexGrow: 1, flexBasis: 120, minWidth: 120, borderRadius: 10, overflow: 'hidden', backgroundColor: tokens.color.field },
  itemImage: { padding: 0 },
  itemFile: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 },
  image: { width: '100%', height: 120, borderRadius: 10 },
  details: { flex: 1, minWidth: 0 },
  name: { overflowWrap: 'anywhere' } as never,
  size: { color: tokens.color.dim, fontSize: 12, lineHeight: 16 },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  caption: {
    borderWidth: 0,
    outlineWidth: 0,
    outlineStyle: 'none',
    resize: 'none',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: tokens.color.field,
    color: tokens.color.text,
    fontFamily: tokens.font.family,
    fontSize: tokens.font.size,
    lineHeight: tokens.font.size * tokens.font.lineHeight,
  } as never,
  captionPhone: { paddingVertical: 9, lineHeight: tokens.font.size * 1.35 },
  footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  foot: { paddingVertical: 9, paddingHorizontal: 18, borderRadius: 10 },
  footHot: { backgroundColor: tokens.color.hover },
  primary: { backgroundColor: tokens.color.accent },
  footText: { fontSize: 14, lineHeight: 18, fontWeight: '600', textTransform: 'uppercase' },
})
