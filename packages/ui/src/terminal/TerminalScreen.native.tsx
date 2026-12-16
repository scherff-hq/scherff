import { useEffect, useRef, useState } from 'react'
import { Linking, StyleSheet, View } from 'react-native'
import { WebView } from 'react-native-webview'
import type { WebViewMessageEvent } from 'react-native-webview'
import { tokens } from '../theme/tokens'
import { pageNavigation } from './navigation'
import { decodeFromPage, encode, proxyScreen } from './bridge'
import type { FromPage, ToPage } from './bridge'
import type { ScreenSlot } from './screen'
import { TERMINAL_PAGE_HTML } from '../../terminal-page/html.generated'

function useBridge(onSlot: (slot: ScreenSlot | undefined) => void, onResize: () => void) {
  const view = useRef<WebView<unknown>>(null)
  const size = useRef({ width: 0, height: 0 })
  const listeners = useRef(new Set<(message: FromPage) => void>())
  const [ready] = useState(() => {
    let resolve: () => void = () => undefined
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { promise, resolve }
  })
  useEffect(() => {
    const post = (message: ToPage): void => {
      view.current?.injectJavaScript(`window.__scherffReceive(${JSON.stringify(encode(message))});true;`)
    }
    const link = {
      post,
      ready: ready.promise,
      listen: (listener: (message: FromPage) => void) => {
        listeners.current.add(listener)
      },
    }
    onSlot({
      create: (screenSize) => proxyScreen(link, screenSize),
      width: () => size.current.width,
      height: () => size.current.height,
      scrollEnd: () => {
        post({ type: 'scrollEnd' })
      },
    })
    const active = listeners.current
    return () => {
      active.clear()
      onSlot(undefined)
    }
  }, [onSlot, ready.promise])
  const onMessage = (event: WebViewMessageEvent): void => {
    const message = decodeFromPage(event.nativeEvent.data)
    if (message === undefined) return
    if (message.type === 'ready') ready.resolve()
    for (const listener of listeners.current) listener(message)
  }
  const onLayout = (width: number, height: number): void => {
    size.current = { width, height }
    onResize()
  }
  return { view, onMessage, onLayout }
}

function leave(request: { url: string }): boolean {
  const verdict = pageNavigation(request.url)
  if (verdict === 'external') Linking.openURL(request.url).catch(() => undefined)
  return verdict === 'stay'
}

export function TerminalScreen({ onSlot, onResize }: { onSlot: (slot: ScreenSlot | undefined) => void; onResize: () => void }): React.JSX.Element {
  const { view, onMessage, onLayout } = useBridge(onSlot, onResize)
  return (
    <View
      testID="term-box"
      style={styles.box}
      onLayout={(event) => {
        onLayout(event.nativeEvent.layout.width, event.nativeEvent.layout.height)
      }}
    >
      <WebView
        ref={view}
        testID="term-screen"
        originWhitelist={['about:blank', 'data:*']}
        onShouldStartLoadWithRequest={leave}
        setSupportMultipleWindows={false}
        source={{ html: TERMINAL_PAGE_HTML }}
        onMessage={onMessage}
        javaScriptEnabled
        scrollEnabled={false}
        hideKeyboardAccessoryView
        keyboardDisplayRequiresUserAction={false}
        style={styles.web}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { flex: 1, minHeight: 0, backgroundColor: tokens.color.bg },
  web: { flex: 1, backgroundColor: tokens.color.bg },
})
