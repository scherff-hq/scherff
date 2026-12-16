import { useEffect, useLayoutEffect } from 'react'
import type { ComponentRef, RefObject } from 'react'
import type { TextInput, TextInputKeyPressEvent } from 'react-native'

export interface KeyDecision {
  key: string
  shiftKey: boolean
}

type PressEvent = TextInputKeyPressEvent & { key?: string; shiftKey?: boolean; preventDefault: () => void }

export function enterProps(handle: (event: KeyDecision) => boolean, send: () => void): { onKeyPress: (event: TextInputKeyPressEvent) => void } {
  return {
    onKeyPress(raw) {
      const event = raw as PressEvent
      const key = event.key ?? raw.nativeEvent.key
      const shiftKey = event.shiftKey === true
      const composing = (raw.nativeEvent as { isComposing?: boolean }).isComposing === true
      if (handle({ key, shiftKey })) {
        event.preventDefault()
        return
      }
      if (key !== 'Enter' || shiftKey || composing) return
      event.preventDefault()
      send()
    },
  }
}

export function useGrow(ref: RefObject<ComponentRef<typeof TextInput> | null>, text: string): void {
  useLayoutEffect(() => {
    const node = ref.current as unknown as HTMLTextAreaElement | null
    if (node === null || typeof node.scrollHeight !== 'number') return
    node.style.height = 'auto'
    if (node.scrollHeight > node.clientHeight) node.style.height = `${String(node.scrollHeight)}px`
  }, [ref, text])
}

export function usePaste(ref: RefObject<ComponentRef<typeof TextInput> | null>, onFiles: (files: File[]) => void): void {
  useEffect(() => {
    const node = ref.current as unknown as HTMLElement | null
    if (node === null || typeof node.addEventListener !== 'function') return undefined
    const onPaste = (event: Event): void => {
      const files = Array.from((event as ClipboardEvent).clipboardData?.files ?? [])
      if (files.length === 0) return
      event.preventDefault()
      onFiles(files)
    }
    node.addEventListener('paste', onPaste)
    return () => {
      node.removeEventListener('paste', onPaste)
    }
  }, [ref, onFiles])
}

export function useInputLimit(): number | string {
  return '40vh'
}

export interface Growing {
  fieldStyle?: { minHeight: number; includeFontPadding: boolean }
  fieldProps?: { rows: number }
  onContentSizeChange?: (event: { nativeEvent: { contentSize: { height: number } } }) => void
}

export function useFieldGrowth(): Growing {
  return { fieldProps: { rows: 1 } }
}
