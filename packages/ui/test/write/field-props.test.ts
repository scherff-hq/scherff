import { expect, test } from 'bun:test'
import { useFieldGrowth as nativeGrowth } from '../../src/write/input.native'
import { useFieldGrowth as webGrowth } from '../../src/write/input'

test('the web field starts as one row and the phone field sets no line count so the native layout can grow it', () => {
  expect(webGrowth().fieldProps).toEqual({ rows: 1 })
  expect(nativeGrowth().fieldProps).toBeUndefined()
})
