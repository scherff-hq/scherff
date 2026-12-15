import { render } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { act } from 'react'
import { HostContext } from '../src/host'
import type { UiHost } from '../src/host'
import { LayoutOverrideContext } from '../src/layout'
import type { LayoutOverride } from '../src/layout'
import { installDom } from './dom'
import { fakeHost } from './host'

export interface RenderUiOptions {
  host?: Partial<UiHost>
  width?: number
  fontScale?: number
  height?: number
  touch?: boolean
}

export interface UiRender extends RenderResult {
  resize(width: number, fontScale?: number): void
}

const DEFAULT_WIDTH = 1280

function wrap(
  ui: React.ReactElement,
  host: UiHost,
  width: number | undefined,
  fontScale: number,
  extra: Pick<LayoutOverride, 'height' | 'touch'> = {},
): React.ReactElement {
  const inner = <HostContext.Provider value={host}>{ui}</HostContext.Provider>
  return width === undefined ? inner : <LayoutOverrideContext.Provider value={{ width, fontScale, ...extra }}>{inner}</LayoutOverrideContext.Provider>
}

export function renderUi(ui: React.ReactElement, opts: RenderUiOptions = {}): UiRender {
  installDom()
  const host = fakeHost(opts.host)
  let fontScale = opts.fontScale ?? 1
  const extra: Pick<LayoutOverride, 'height' | 'touch'> = {
    height: opts.height ?? window.innerHeight,
    ...(opts.touch === undefined ? {} : { touch: opts.touch }),
  }
  const view = render(wrap(ui, host, opts.width ?? DEFAULT_WIDTH, fontScale, extra))
  return Object.assign(view, {
    resize(width: number, scale: number = fontScale): void {
      fontScale = scale
      act(() => {
        view.rerender(wrap(ui, host, width, fontScale, extra))
      })
    },
  })
}
