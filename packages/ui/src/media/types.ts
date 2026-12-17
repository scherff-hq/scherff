import type { Block } from '@scherff/sdk/browser'

export type FileBlock = Extract<Block, { type: 'file' }>
