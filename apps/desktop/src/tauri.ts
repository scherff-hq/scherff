import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link'
import { fetch as tauriFetch } from '@tauri-apps/plugin-http'
import { openUrl } from '@tauri-apps/plugin-opener'
import { hostname } from '@tauri-apps/plugin-os'
import { Store } from '@tauri-apps/plugin-store'
import WebSocket from '@tauri-apps/plugin-websocket'
import type { KeyValue } from '@scherff/ui'
import type { Secrets } from './credentials'
import type { DesktopEnv } from './DesktopApp'
import { withoutOrigin } from './fetch'
import { createUpdates } from './updates'
import type { Updates } from './updates'

const STORE_FILE = 'scherff.json'
const FALLBACK_NAME = 'Desktop'
const NAME_MAX = 60

function tauriKeyValue(store: Store): KeyValue {
  return {
    get: async (key) => (await store.get<string>(key)) ?? null,
    set: (key, value) => store.set(key, value),
    remove: async (key) => {
      await store.delete(key)
    },
    keys: () => store.keys(),
  }
}

function keychainSecrets(): Secrets {
  return {
    get: (key) => invoke<string | null>('secret_get', { key }),
    set: (key, value) => invoke('secret_set', { key, value }),
    remove: (key) => invoke('secret_delete', { key }),
  }
}

function onPairLink(listener: (link: string) => void): () => void {
  void getCurrent().then((urls) => {
    urls?.forEach(listener)
  })
  const stop = onOpenUrl((urls) => {
    urls.forEach(listener)
  })
  return () => {
    void stop.then((release) => {
      release()
    })
  }
}

function tauriUpdates(): Updates {
  return createUpdates({
    check: async (origin) => {
      const version = await invoke<string | null>('update_check', { origin })
      return version === null ? null : { download: () => invoke('update_download'), install: () => invoke('update_install') }
    },
    restart: () => invoke('app_restart'),
  })
}

export async function tauriEnv(): Promise<DesktopEnv> {
  const [store, appVersion, name] = await Promise.all([Store.load(STORE_FILE), getVersion(), hostname()])
  return {
    store: tauriKeyValue(store),
    secrets: keychainSecrets(),
    onPairLink,
    updates: tauriUpdates(),
    fetcher: withoutOrigin(tauriFetch),
    connect: (url, config) => WebSocket.connect(url, config),
    openUrl: (url) => {
      openUrl(url).catch(() => undefined)
    },
    deviceName: () => Promise.resolve((name ?? FALLBACK_NAME).slice(0, NAME_MAX)),
    appVersion,
    language: navigator.language,
  }
}
