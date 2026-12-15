import type { Shown } from '@scherff/client'
import type { Point } from './press'

export interface MenuItem {
  label: Shown
  run: () => void
  danger?: boolean
  keep?: boolean
  current?: boolean
  indent?: number
  disabled?: boolean
}

export interface MenuOptions {
  owner?: string
  back?: () => void
}

export interface MenuApi {
  show: (at: Point, title: Shown | undefined, items: MenuItem[], options?: MenuOptions) => void
  close: () => void
  ownedBy: (owner: string) => boolean
}
