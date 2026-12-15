import { expect, test } from 'bun:test'
import { bootSchema, pairResponseSchema } from '../src/api/schemas'

test('a newer hub version is readable so the app can ask for an update', () => {
  expect(bootSchema.shape.apiVersion.parse(2)).toBe(2)
  expect(pairResponseSchema.shape.apiVersion.parse(2)).toBe(2)
})
