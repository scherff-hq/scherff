import { describe, expect, test } from 'bun:test'
import type { Conversation, Ulid } from '@scherff/sdk'
import { chainBack, childrenOf, latestLive, newestInChain } from '../../src/sessions/titles'

const id = (name: string): Ulid => name

const make = (name: string, createdAt: number, rolledFrom?: string): Conversation => ({
  id: id(name),
  kind: 'session',
  title: name,
  ...(rolledFrom === undefined ? {} : { rolledFrom: id(rolledFrom) }),
  status: 'open',
  createdAt,
  updatedAt: createdAt,
})

const A = make('A', 1)
const B = make('B', 2, 'A')
const C = make('C', 3, 'A')
const D = make('D', 4, 'B')
const all = [A, B, C, D]
const live =
  (...ids: string[]) =>
  (candidate: Ulid) =>
    ids.includes(candidate)

describe('conversation chain helpers', () => {
  test('chainBack walks the rolledFrom ancestors', () => {
    expect(chainBack(all, id('D'))).toEqual(['D', 'B', 'A'])
  })

  test('childrenOf lists direct children newest first', () => {
    expect(childrenOf(all, id('A')).map((c) => c.id)).toEqual(['C', 'B'])
  })

  test('latestLive prefers the node itself, then the newest live descendant', () => {
    expect(latestLive(all, id('A'), live('A', 'C'))).toBe('A')
    expect(latestLive(all, id('A'), live('B', 'C'))).toBe('C')
    expect(latestLive(all, id('A'), live('D'))).toBe('D')
    expect(latestLive(all, id('A'), live())).toBeUndefined()
  })

  test('newestInChain returns the most recently created descendant', () => {
    expect(newestInChain(all, id('A'))?.id).toBe('D')
  })

  test('a two-node cycle terminates', () => {
    const x = make('X', 1, 'Y')
    const y = make('Y', 2, 'X')
    expect(chainBack([x, y], id('X'))).toEqual(['X', 'Y'])
    expect(latestLive([x, y], id('X'), live())).toBeUndefined()
    expect(newestInChain([x, y], id('X'))?.id).toBe('Y')
  })
})
