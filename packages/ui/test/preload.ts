import { afterEach, beforeEach, setSystemTime } from 'bun:test'
import { plugin } from 'bun'
import { setUiLocale } from '@scherff/client'
import { domInstalled, installDom, uninstallDom } from './dom'
import { reactNativeWebPath, webSpecifiers } from '../web/resolve'

const realSetTimeout = globalThis.setTimeout
const pending = new Set<Parameters<typeof clearTimeout>[0]>()

beforeEach(() => {
  const tracked = (handler: TimerHandler, delay?: number, ...args: unknown[]): unknown => {
    const id = (realSetTimeout as unknown as (...all: unknown[]) => unknown)(handler, delay, ...args)
    pending.add(id as Parameters<typeof clearTimeout>[0])
    return id
  }
  globalThis.setTimeout = tracked as unknown as typeof setTimeout
})

const sharedCleanups = ((globalThis as Record<symbol, Set<() => void> | undefined>)[Symbol.for('scherff.afterEachCleanups')] ??= new Set())

afterEach(async () => {
  if (domInstalled()) {
    ;(await import('@testing-library/react')).cleanup()
    const { InteractionManager } = (await import('react-native')) as unknown as { InteractionManager: { runAfterInteractions: () => PromiseLike<unknown> } }
    await InteractionManager.runAfterInteractions()
  }
  for (const id of pending) clearTimeout(id)
  pending.clear()
  globalThis.setTimeout = realSetTimeout
  setUiLocale('en')
  setSystemTime()
  uninstallDom()
  for (const cleanup of sharedCleanups) cleanup()
})

plugin({
  name: 'react-native-web-for-tests',
  setup(build) {
    build.onLoad({ filter: /node_modules\/react-native\/index\.js$/ }, () => ({
      contents: `import '${import.meta.dir}/dom-install'\nexport * from '${reactNativeWebPath()}'\nimport '${import.meta.dir}/dom-uninstall'`,
      loader: 'js',
    }))
    build.onLoad({ filter: /packages\/ui\/(src|test)\/.*\.tsx?$/ }, async ({ path }) => ({
      contents: webSpecifiers(await Bun.file(path).text(), path),
      loader: path.endsWith('x') ? 'tsx' : 'ts',
    }))
  },
})

installDom()
await import('react-dom/client')
uninstallDom()
