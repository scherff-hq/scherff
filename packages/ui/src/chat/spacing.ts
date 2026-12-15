import type { Block } from '@scherff/sdk/browser'
import type { MarkdownToken, MarkdownTokens } from '@scherff/client'

export interface Edges {
  top: number
  bottom: number
}

export interface Placed {
  marginTop: number
  marginBottom: number
}

const BODY = 16
const TEXT_EDGE = 0.4 * BODY
const CODE_EDGE = 6
const RULE_EDGE = 8
const HEADING_EM = [0.67, 0.83, 1, 1.33, 1.67, 2.33] as const

const HEADING_SIZE = [32, 24, 18.72, 16, 13.28, 10.72] as const
export const LINE_RATIO = 1.3125

const same = (value: number): Edges => ({ top: value, bottom: value })

export function headingSize(depth: number): number {
  return HEADING_SIZE[Math.min(Math.max(depth, 1), 6) - 1] ?? BODY
}

export function tokenEdges(token: MarkdownToken): Edges {
  switch (token.type) {
    case 'heading': {
      const depth = Math.min(Math.max((token as MarkdownTokens.Heading).depth, 1), 6)
      return same((HEADING_EM[depth - 1] ?? 1) * headingSize(depth))
    }
    case 'code':
    case 'table':
      return same(CODE_EDGE)
    case 'hr':
      return same(RULE_EDGE)
    default:
      return same(TEXT_EDGE)
  }
}

export function blockEdges(block: Block): Edges {
  switch (block.type) {
    case 'quote':
      return same(TEXT_EDGE)
    case 'code':
    case 'screen':
    case 'table':
      return same(CODE_EDGE)
    default:
      return same(0)
  }
}

export function place(edges: Edges[], keepEnds: boolean): Placed[] {
  return edges.map((edge, at) => {
    const before = edges[at - 1]
    const last = at === edges.length - 1
    return {
      marginTop: before === undefined ? (keepEnds ? edge.top : 0) : Math.max(before.bottom, edge.top),
      marginBottom: last && keepEnds ? edge.bottom : 0,
    }
  })
}
