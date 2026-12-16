import { Window } from 'happy-dom'

const KEYS = [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'Node',
  'Element',
  'HTMLElement',
  'SVGElement',
  'Text',
  'DocumentFragment',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'matchMedia',
  'KeyboardEvent',
  'MouseEvent',
  'FocusEvent',
  'CustomEvent',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'HTMLIFrameElement',
  'ShadowRoot',
  'Document',
  'IS_REACT_ACT_ENVIRONMENT',
]

const shared = globalThis as unknown as Record<string, unknown>
const win = new Window({ url: 'http://127.0.0.1/', width: 1280, height: 800 })
const source = win as unknown as Record<string, unknown>

let installed = false

export function domInstalled(): boolean {
  return installed
}

export function installDom(): void {
  installed = true
  for (const key of KEYS) shared[key] = key === 'window' ? win : key === 'IS_REACT_ACT_ENVIRONMENT' ? true : source[key]
}

export function uninstallDom(): void {
  installed = false
  for (const key of KEYS) Reflect.deleteProperty(shared, key)
}
